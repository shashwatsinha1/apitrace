import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { apiTracker } from "../sdk/dist/esm/index.js";

async function deliver(responses) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => responses[Math.min(calls++, responses.length - 1)];
  const tracker = apiTracker({ apiKey: "test", trackerUrl: "http://tracker.test" });
  try {
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    tracker({ path: "/a", method: "GET" }, res, () => {});
    res.emit("finish");
    await tracker.flush();
    return { calls, stats: tracker.stats() };
  } finally {
    await tracker.shutdown();
    globalThis.fetch = original;
  }
}
const limited = (seconds) => ({ ok: false, status: 429, headers: new Headers({ "Retry-After": seconds }) });

test("retries a short rate limit and counts the log as sent", async () => {
  assert.deepEqual(await deliver([limited("1"), { ok: true, status: 202 }]), { calls: 2, stats: { sent: 1, dropped: 0, queued: 0 } });
});

test("drops a long quota wait without retrying", async () => {
  assert.deepEqual(await deliver([limited("3600")]), { calls: 1, stats: { sent: 0, dropped: 1, queued: 0 } });
});
