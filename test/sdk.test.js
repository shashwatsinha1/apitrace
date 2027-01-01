import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import test from "node:test";
import express from "express";
import { apiTracker } from "apitrace-sdk";

const require = createRequire(import.meta.url);
const okResponse = () => ({ ok: true, status: 202 });
const localTrackerUrl = "http://127.0.0.1:4000";
const localApiTracker = (options) => apiTracker({ trackerUrl: localTrackerUrl, ...options });

function withFetch(mock, callback) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  return Promise.resolve()
    .then(callback)
    .finally(() => {
      globalThis.fetch = original;
    });
}

function record(middleware, { path = "/work", method = "GET", route = "/work", baseUrl = "", ip = "127.0.0.1", status = 200, ms = 1 } = {}) {
  const res = new EventEmitter();
  res.statusCode = status;
  const req = {
    path,
    method,
    route: route === undefined ? undefined : { path: route },
    baseUrl,
    ip,
    socket: { remoteAddress: ip },
  };
  let nextCalled = false;
  middleware(req, res, () => { nextCalled = true; });
  res.emit("finish");
  return nextCalled;
}

async function waitFor(predicate, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(predicate(), "condition did not become true before timeout");
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function close(server) {
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test("middleware measures duration and captures mounted Express route patterns", async () => {
  const received = [];
  const backend = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push(...JSON.parse(Buffer.concat(chunks).toString("utf8")));
    res.writeHead(202).end();
  });
  const backendPort = await listen(backend);
  const app = express();
  const middleware = localApiTracker({ apiKey: "test-key", trackerUrl: `http://127.0.0.1:${backendPort}`, batchSize: 1 });
  const router = express.Router();
  app.use(middleware);
  router.get("/users/:id", async (_req, res) => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    res.json({ ok: true });
  });
  app.use("/api", router);
  const appServer = app.listen(0, "127.0.0.1");
  await once(appServer, "listening");

  try {
    const response = await fetch(`http://127.0.0.1:${appServer.address().port}/api/users/42`);
    assert.equal(response.status, 200);
    await waitFor(() => received.length === 1);
    assert.equal(received[0].route, "/api/users/:id");
    assert.equal(received[0].method, "GET");
    assert.equal(received[0].status, 200);
    assert.ok(received[0].ms >= 15, `expected duration >= 15ms, received ${received[0].ms}`);
    assert.equal(typeof received[0].at, "string");
    assert.match(received[0].ip, /^127\.0\.0\.1$/);
  } finally {
    await middleware.shutdown();
    await close(appServer);
    await close(backend);
  }
});

test("flushes immediately at the configured batch size and avoids overlapping requests", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  await withFetch(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return okResponse();
  }, async () => {
    let requests = 0;
    const original = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      requests += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try { return await original(...args); } finally { inFlight -= 1; }
    };
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 2, flushIntervalMs: 60_000 });
    try {
      record(middleware);
      record(middleware);
      record(middleware);
      record(middleware);
      await waitFor(() => requests >= 1);
      await middleware.flush();
      assert.equal(requests, 2);
      assert.equal(maxInFlight, 1);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("serverless waitUntil calls are registered before next and concurrent requests each deliver once", async () => {
  let releaseFirst;
  const payloads = [];
  const waitUntilPromises = [];
  await withFetch(async (_url, init) => {
    payloads.push(JSON.parse(init.body));
    if (payloads.length === 1) return new Promise((resolve) => { releaseFirst = () => resolve(okResponse()); });
    return okResponse();
  }, async () => {
    const middleware = localApiTracker({
      apiKey: "serverless-test-key",
      batchSize: 50,
      flushIntervalMs: 60_000,
      waitUntil(promise) { waitUntilPromises.push(promise); },
    });
    const enterRequest = (route) => {
      const res = new EventEmitter();
      res.statusCode = 200;
      middleware({ path: route, method: "GET", route: { path: route } }, res, () => {
        assert.equal(waitUntilPromises.length, route === "/first" ? 1 : 2);
      });
      return res;
    };
    try {
      const first = enterRequest("/first");
      first.emit("finish");
      await waitFor(() => typeof releaseFirst === "function");
      const second = enterRequest("/second");
      second.emit("finish");
      releaseFirst();
      await Promise.all(waitUntilPromises);

      const deliveredRoutes = payloads.flat().map((log) => log.route);
      assert.deepEqual(deliveredRoutes.sort(), ["/first", "/second"]);
      assert.equal(new Set(deliveredRoutes).size, 2);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("serverless waitUntil resolves on close when a request is aborted", async () => {
  let registered;
  let sends = 0;
  await withFetch(async () => { sends += 1; return okResponse(); }, async () => {
    const middleware = localApiTracker({ apiKey: "serverless-test-key", waitUntil(promise) { registered = promise; } });
    const res = new EventEmitter();
    res.statusCode = 200;
    try {
      middleware({ path: "/aborted", method: "GET", route: { path: "/aborted" } }, res, () => {});
      assert.ok(registered instanceof Promise);
      res.emit("close");
      await Promise.race([registered, new Promise((_, reject) => setTimeout(() => reject(new Error("waitUntil promise stayed pending")), 250))]);
      assert.equal(sends, 0);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("serverless waitUntil joins a batch already started by the timer", async () => {
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let timerTick;
  let releaseIngest;
  let registered;
  try {
    await withFetch(() => new Promise((resolve) => { releaseIngest = () => resolve(okResponse()); }), async () => {
      globalThis.setInterval = (callback) => { timerTick = callback; return { unref() {} }; };
      globalThis.clearInterval = () => {};
      const middleware = localApiTracker({ apiKey: "serverless-test-key", waitUntil(promise) { registered = promise; } });
      const res = new EventEmitter();
      res.statusCode = 200;
      try {
        middleware({ path: "/timer-flight", method: "GET", route: { path: "/timer-flight" } }, res, () => {});
        res.once("finish", () => timerTick());
        res.emit("finish");
        await waitFor(() => typeof releaseIngest === "function");
        let settled = false;
        registered.then(() => { settled = true; });
        await Promise.resolve();
        assert.equal(settled, false);
        releaseIngest();
        await registered;
        assert.equal(settled, true);
        assert.equal(middleware.stats().sent, 1);
      } finally {
        await middleware.shutdown();
      }
    });
  } finally {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});

test("serverless delivery respects the ingest request timeout", async () => {
  let registered;
  let aborts = 0;
  const keepAlive = setTimeout(() => {}, 6000);
  try {
    await withFetch((_url, { signal }) => new Promise((_resolve, reject) => {
      const onAbort = () => { aborts += 1; reject(signal.reason); };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }), async () => {
      const middleware = localApiTracker({ apiKey: "serverless-test-key", waitUntil(promise) { registered = promise; } });
      const res = new EventEmitter();
      res.statusCode = 200;
      try {
        middleware({ path: "/timeout", method: "GET", route: { path: "/timeout" } }, res, () => {});
        res.emit("finish");
        const startedAt = Date.now();
        await registered;
        assert.ok(aborts >= 1);
        assert.ok(Date.now() - startedAt < 6000, "serverless delivery should not wait through the normal 90-second retry window");
        assert.equal(middleware.stats().dropped, 1);
      } finally {
        await middleware.shutdown();
      }
    });
  } finally {
    clearTimeout(keepAlive);
  }
});

test("a throwing serverless waitUntil hook does not delay next or break delivery", async () => {
  let sends = 0;
  const errors = [];
  await withFetch(async () => { sends += 1; return okResponse(); }, async () => {
    const originalError = console.error;
    console.error = (...values) => errors.push(values.join(" "));
    const middleware = localApiTracker({ apiKey: "serverless-test-key", waitUntil() { throw new Error("host hook failed"); } });
    const res = new EventEmitter();
    res.statusCode = 200;
    let nextCalled = false;
    try {
      middleware({ path: "/throwing-hook", method: "GET", route: { path: "/throwing-hook" } }, res, () => { nextCalled = true; });
      assert.equal(nextCalled, true);
      res.emit("finish");
      await waitFor(() => sends === 1);
      assert.ok(errors.some((message) => message.includes("waitUntil hook failed")));
    } finally {
      console.error = originalError;
      await middleware.shutdown();
    }
  });
});

test("normal Node mode keeps batching and does not force a waitUntil flush", async () => {
  let requests = 0;
  await withFetch(async () => { requests += 1; return okResponse(); }, async () => {
    const middleware = localApiTracker({ apiKey: "node-test-key", batchSize: 2, flushIntervalMs: 60_000 });
    try {
      record(middleware);
      assert.equal(middleware.stats().queued, 1);
      assert.equal(requests, 0);
      await middleware.flush();
      assert.equal(requests, 1);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("caps batchSize at 500 and keeps serialized ingest payloads below 256 KB", async () => {
  assert.throws(() => localApiTracker({ apiKey: "test-key", batchSize: 501 }), RangeError);

  const payloads = [];
  await withFetch(async (_url, init) => {
    const body = String(init.body);
    assert.ok(Buffer.byteLength(body, "utf8") < 256 * 1024);
    const batch = JSON.parse(body);
    assert.ok(batch.length <= 500);
    payloads.push(batch);
    return okResponse();
  }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 500 });
    try {
      const longRoute = `/${"x".repeat(2047)}`;
      for (let count = 0; count < 500; count += 1) record(middleware, { route: longRoute });
      await middleware.shutdown();
    } finally {
      await middleware.shutdown();
    }
  });

  assert.ok(payloads.length > 1);
  assert.equal(payloads.flat().length, 500);
});

test("periodically flushes batches smaller than batchSize", async () => {
  let requests = 0;
  await withFetch(async () => { requests += 1; return okResponse(); }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 10, flushIntervalMs: 20 });
    try {
      record(middleware);
      await waitFor(() => requests === 1);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("retries failed requests with bounded exponential backoff", async () => {
  let attempts = 0;
  await withFetch(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("connection refused");
    return attempts === 2 ? { ok: false, status: 503 } : okResponse();
  }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 1 });
    try {
      record(middleware);
      await waitFor(() => attempts === 3);
      assert.equal(attempts, 3);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("caps the queue at 1000 and drops the oldest queued record", async () => {
  let releaseFirst;
  const payloads = [];
  await withFetch(async (_url, init) => {
    payloads.push(JSON.parse(init.body));
    if (payloads.length === 1) {
      return new Promise((resolve) => { releaseFirst = () => resolve(okResponse()); });
    }
    return okResponse();
  }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 2, flushIntervalMs: 60_000 });
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      record(middleware, { ms: 0 });
      record(middleware, { ms: 1 });
      await waitFor(() => typeof releaseFirst === "function");
      for (let ms = 0; ms < 1001; ms += 1) record(middleware, { path: `/queued/${ms}`, route: `/queued/${ms}` });
      releaseFirst();
      await waitFor(() => payloads.length >= 2);
      assert.equal(payloads[0].length, 2);
      assert.equal(payloads[1].length, 2);
      assert.equal(payloads[1][0].route, "/queued/1");
    } finally {
      console.warn = originalWarn;
      await middleware.shutdown();
    }
  });
});

test("shutdown flushes records below the batch threshold", async () => {
  let sent = 0;
  await withFetch(async (_url, init) => { sent += JSON.parse(init.body).length; return okResponse(); }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 50 });
    record(middleware);
    await middleware.shutdown();
    assert.equal(sent, 1);
  });
});

test("beforeExit triggers a final flush", async () => {
  let received = 0;
  const backend = createServer(async (req, res) => {
    for await (const _chunk of req) { /* consume body */ }
    received += 1;
    res.writeHead(202).end();
  });
  const port = await listen(backend);
  const moduleUrl = new URL("../sdk/dist/esm/index.js", import.meta.url).href;
  const source = `
    import { apiTracker } from ${JSON.stringify(moduleUrl)};
    import { EventEmitter } from "node:events";
    const middleware = apiTracker({ apiKey: "child", trackerUrl: "http://127.0.0.1:${port}", batchSize: 50 });
    const res = new EventEmitter(); res.statusCode = 200;
    middleware({ path: "/before-exit", method: "GET", route: { path: "/before-exit" }, baseUrl: "", ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } }, res, () => {});
    res.emit("finish");
  `;
  try {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: "ignore" });
    const [code, signal] = await once(child, "close");
    assert.equal(code, 0, `child ended with signal ${signal}`);
    assert.equal(received, 1);
  } finally {
    await close(backend);
  }
});

test("a slow backend does not block the middleware or Express next()", async () => {
  let release;
  await withFetch(() => new Promise((resolve) => { release = resolve; }), async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 1 });
    try {
      assert.equal(record(middleware), true);
      await waitFor(() => typeof release === "function");
      release(okResponse());
      await middleware.shutdown();
    } finally {
      await middleware.shutdown();
    }
  });
});

test("a backend request that exceeds the 3-second timeout is aborted and retried", async () => {
  let attempts = 0;
  let aborts = 0;
  await withFetch((_url, { signal }) => {
    attempts += 1;
    if (attempts > 1) return Promise.resolve(okResponse());
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        aborts += 1;
        reject(signal.reason);
      }, { once: true });
    });
  }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 1 });
    try {
      assert.equal(record(middleware), true);
      await waitFor(() => attempts === 2, 5000);
      assert.equal(aborts, 1);
    } finally {
      await middleware.shutdown();
    }
  });
});

test("does not retry client errors", async () => {
  for (const status of [400, 401]) {
    let attempts = 0;
    await withFetch(async () => { attempts += 1; return { ok: false, status }; }, async () => {
      const middleware = localApiTracker({ apiKey: "test-key", batchSize: 1 });
      try {
        record(middleware);
        await waitFor(() => attempts === 1);
        assert.equal(attempts, 1);
      } finally {
        await middleware.shutdown();
      }
    });
  }
});

test("drops daily quota 429 responses quietly and keeps the host request synchronous", async () => {
  let attempts = 0;
  const output = [];
  await withFetch(async () => { attempts += 1; return { ok: false, status: 429 }; }, async () => {
    const originalError = console.error;
    const originalWarn = console.warn;
    console.error = (...values) => output.push(values.join(" "));
    console.warn = (...values) => output.push(values.join(" "));
    const middleware = localApiTracker({ apiKey: "quota-test-key", batchSize: 1 });
    try {
      const started = Date.now();
      assert.equal(record(middleware), true);
      assert.ok(Date.now() - started < 100);
      await waitFor(() => attempts === 1);
      await middleware.flush();
      assert.deepEqual(output, []);
      assert.equal(attempts, 1);
    } finally {
      console.error = originalError;
      console.warn = originalWarn;
      await middleware.shutdown();
    }
  });
});

test("API keys are not included in SDK failure logs", async () => {
  const apiKey = "never-log-this-api-key";
  const output = [];
  await withFetch(async () => ({ ok: false, status: 401 }), async () => {
    const originalError = console.error;
    console.error = (...values) => { output.push(values.join(" ")); };
    const middleware = localApiTracker({ apiKey, batchSize: 1 });
    try {
      record(middleware);
      await waitFor(() => output.length > 0);
      assert.equal(output.some((line) => line.includes(apiKey)), false);
    } finally {
      console.error = originalError;
      await middleware.shutdown();
    }
  });
});

test("ignorePaths, maskIp, and enabled options are honored", async () => {
  let payload;
  await withFetch(async (_url, init) => { payload = JSON.parse(init.body); return okResponse(); }, async () => {
    const middleware = localApiTracker({ apiKey: "test-key", batchSize: 1, ignorePaths: ["/health"], maskIp: true });
    try {
      record(middleware, { path: "/health/ready", ms: 1 });
      record(middleware, { path: "/work", ip: "192.168.10.55", ms: 2 });
      await waitFor(() => payload);
      assert.equal(payload.length, 1);
      assert.equal(payload[0].ip, "192.168.10.0");
    } finally {
      await middleware.shutdown();
    }

    let disabledRequests = 0;
    const disabled = localApiTracker({ apiKey: "test-key", enabled: false });
    await withFetch(async () => { disabledRequests += 1; return okResponse(); }, async () => {
      assert.equal(record(disabled), true);
      await disabled.shutdown();
      assert.equal(disabledRequests, 0);
    });
  });
});

test("SIGTERM makes a final bounded flush and then preserves Node termination", async () => {
  let received = 0;
  const backend = createServer(async (req, res) => {
    for await (const _chunk of req) { /* consume body */ }
    received += 1;
    res.writeHead(202).end();
  });
  const port = await listen(backend);
  const moduleUrl = new URL("../sdk/dist/esm/index.js", import.meta.url).href;
  const source = `
    import { apiTracker } from ${JSON.stringify(moduleUrl)};
    import { EventEmitter } from "node:events";
    const middleware = apiTracker({ apiKey: "child", trackerUrl: "http://127.0.0.1:${port}", batchSize: 1 });
    const res = new EventEmitter(); res.statusCode = 200;
    middleware({ path: "/sigterm", method: "GET", route: { path: "/sigterm" }, baseUrl: "", ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } }, res, () => {});
    res.emit("finish");
    process.emit("SIGTERM");
  `;

  try {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const [code, signal] = await once(child, "close");
    if (process.platform === "win32") {
      assert.equal(signal === "SIGTERM" || code === 1, true, stderr);
    } else {
      assert.equal(code, null, stderr);
      assert.equal(signal, "SIGTERM");
    }
    assert.equal(received, 1);
  } finally {
    await close(backend);
  }
});

test("SIGTERM flush does not duplicate a host one-time signal handler", async () => {
  let received = 0;
  const backend = createServer(async (req, res) => {
    for await (const _chunk of req) { /* consume body */ }
    received += 1;
    res.writeHead(202).end();
  });
  const port = await listen(backend);
  const moduleUrl = new URL("../sdk/dist/esm/index.js", import.meta.url).href;
  const source = `
    import { EventEmitter } from "node:events";
    let signalCalls = 0;
    process.once("SIGTERM", () => { signalCalls += 1; setTimeout(() => process.exit(signalCalls === 1 ? 0 : 2), 250); });
    const { apiTracker } = await import(${JSON.stringify(moduleUrl)});
    const middleware = apiTracker({ apiKey: "child", trackerUrl: "http://127.0.0.1:${port}", batchSize: 1 });
    const res = new EventEmitter(); res.statusCode = 200;
    middleware({ path: "/sigterm-host-handler", method: "GET", route: { path: "/sigterm-host-handler" }, baseUrl: "", ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } }, res, () => {});
    res.emit("finish");
    process.emit("SIGTERM");
  `;

  try {
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: "ignore" });
    const [code, signal] = await once(child, "close");
    assert.equal(code, 0, `child ended with signal ${signal}`);
    assert.equal(received, 1);
  } finally {
    await close(backend);
  }
});

test("package provides both ESM and CommonJS entry points", () => {
  const cjs = require("apitrace-sdk");
  assert.equal(typeof cjs.apiTracker, "function");
  assert.equal(typeof apiTracker, "function");
  assert.equal(existsSync(new URL("../sdk/dist/esm/index.d.ts", import.meta.url)), true);
  assert.equal(existsSync(new URL("../sdk/dist/cjs/index.d.cts", import.meta.url)), true);
});

test("default tracker URL is production and trackerUrl keeps overriding it", async () => {
  const urls = [];
  await withFetch(async (url) => { urls.push(String(url)); return okResponse(); }, async () => {
    const productionDefault = apiTracker({ apiKey: "test-key", batchSize: 1 });
    record(productionDefault);
    await productionDefault.shutdown();

    const localOverride = apiTracker({ apiKey: "test-key", trackerUrl: localTrackerUrl, batchSize: 1 });
    record(localOverride);
    await localOverride.shutdown();
  });
  assert.deepEqual(urls, [
    "https://apitrace-api-f9lq.onrender.com/v1/ingest",
    "http://127.0.0.1:4000/v1/ingest",
  ]);
});

test("trims a very long trailing slash run from caller-provided trackerUrl", async () => {
  let requestedUrl;
  const trackerUrl = `https://example.invalid${"/".repeat(200_000)}`;
  await withFetch(async (url) => { requestedUrl = url; return okResponse(); }, async () => {
    const middleware = apiTracker({ apiKey: "long-url-test-key", trackerUrl, batchSize: 1 });
    try {
      assert.equal(record(middleware), true);
      await waitFor(() => requestedUrl !== undefined);
      assert.equal(requestedUrl, "https://example.invalid/v1/ingest");
    } finally {
      await middleware.shutdown();
    }
  });
});
