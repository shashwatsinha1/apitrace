import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createProjectApiKey } from "../lib/api-keys.js";
import { createAccessToken } from "../lib/auth.js";
import { createAuthenticatedUserRateLimiter } from "../lib/authenticated-rate-limit.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "authenticated-rate-limit-test-secret-32-bytes";

async function withServer(t, db, authenticatedUserLimiter) {
  const server = createMonitorApp({ db, tokenSecret, authenticatedUserLimiter }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("authenticated rate limits are per user and cover /me and /logout", async (t) => {
  const db = {
    async query(sql) {
      if (sql.startsWith("SELECT id, name, email, created_at, updated_at FROM users")) {
        return { rows: [{ id: "1", name: "Test", email: "test@example.test" }] };
      }
      throw new Error("Unexpected query in authenticated limiter test");
    },
  };
  const origin = await withServer(t, db, createAuthenticatedUserRateLimiter({ limit: 2, windowMs: 60_000 }));
  const headers = (userId) => ({ Authorization: `Bearer ${createAccessToken(userId, tokenSecret)}` });

  assert.equal((await fetch(`${origin}/v1/auth/me`, { headers: headers("1") })).status, 200);
  assert.equal((await fetch(`${origin}/v1/auth/me`, { headers: headers("1") })).status, 200);
  const limited = await fetch(`${origin}/v1/auth/logout`, { method: "POST", headers: headers("1") });
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("retry-after") ?? "", /^\d+$/);
  assert.deepEqual(await limited.json(), {
    error: "rate_limited",
    message: "Too many requests. Try again after the Retry-After delay.",
  });

  assert.equal((await fetch(`${origin}/v1/auth/me`, { headers: headers("2") })).status, 200);
});

test("health, readiness, and API-key ingest stay outside the authenticated user limiter", async (t) => {
  const apiKey = createProjectApiKey();
  const db = {
    async query(sql, args = []) {
      if (sql === "SELECT 1") return { rows: [{ "?column?": 1 }] };
      if (sql.includes("SELECT id, project_id, key_prefix, key_hash FROM api_keys")) {
        const candidate = args[0] === apiKey.keyPrefix
          ? { id: "key-1", project_id: "project-1", key_prefix: apiKey.keyPrefix, key_hash: apiKey.keyHash }
          : null;
        return { rows: candidate ? [candidate] : [] };
      }
      if (sql.includes("UPDATE api_keys SET last_used_at")) return { rows: [{ project_id: "project-1" }] };
      if (sql.includes("INSERT INTO rate_limit_buckets")) {
        return { rows: [{ hit_count: 1, window_ends_at: new Date(Date.now() + 60_000) }] };
      }
      throw new Error("Unexpected query in unaffected route test");
    },
  };
  const origin = await withServer(t, db, createAuthenticatedUserRateLimiter({ limit: 1, windowMs: 60_000 }));

  for (let index = 0; index < 3; index += 1) {
    assert.equal((await fetch(`${origin}/health`)).status, 200);
    assert.equal((await fetch(`${origin}/health/ready`)).status, 200);
    const ingest = await fetch(`${origin}/v1/ingest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey.key}`, "Content-Type": "application/json" },
      body: "[]",
    });
    assert.equal(ingest.status, 202);
  }
});
