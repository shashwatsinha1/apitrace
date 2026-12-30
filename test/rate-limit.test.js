import assert from "node:assert/strict";
import test from "node:test";
import { createProjectApiKey } from "../lib/api-keys.js";
import { consumeRateLimit, hashRateLimitKey } from "../lib/rate-limit.js";
import { createIngestAuthentication } from "../server.js";

test("rate-limit keys are secret hashes scoped by account or key identity", () => {
  const first = hashRateLimitKey("a sufficiently long secret", "login_account", "user@example.test");
  const second = hashRateLimitKey("a sufficiently long secret", "login_account", "other@example.test");
  const otherScope = hashRateLimitKey("a sufficiently long secret", "signup_account", "user@example.test");
  assert.equal(first.length, 32);
  assert.notDeepEqual(first, second);
  assert.notDeepEqual(first, otherScope);
  assert.notDeepEqual(first, hashRateLimitKey("a different sufficiently long secret", "login_account", "user@example.test"));
});

test("persistent bucket allows 600 requests per ingest key and isolates separate keys", async () => {
  const buckets = new Map();
  const db = {
    async query(_sql, [scope, keyHash, limitSeconds]) {
      const key = `${scope}:${Buffer.from(keyHash).toString("hex")}`;
      const now = Date.now();
      let bucket = buckets.get(key);
      if (!bucket || bucket.until <= now) bucket = { count: 0, until: now + limitSeconds * 1000 };
      bucket.count += 1;
      buckets.set(key, bucket);
      return { rows: [{ hit_count: bucket.count, window_ends_at: new Date(bucket.until) }] };
    },
  };
  const keyOne = hashRateLimitKey("test secret", "ingest_key", "key-one-id");
  const keyTwo = hashRateLimitKey("test secret", "ingest_key", "key-two-id");
  for (let count = 0; count < 600; count += 1) {
    assert.equal((await consumeRateLimit(db, { scope: "ingest_key", keyHash: keyOne, limit: 600, windowSeconds: 60 })).allowed, true);
  }
  assert.equal((await consumeRateLimit(db, { scope: "ingest_key", keyHash: keyOne, limit: 600, windowSeconds: 60 })).allowed, false);
  assert.equal((await consumeRateLimit(db, { scope: "ingest_key", keyHash: keyTwo, limit: 600, windowSeconds: 60 })).allowed, true);
});

test("ingest authentication enforces 600 calls per API key without relying on client IP", async () => {
  const secret = "a test-only auth secret with enough entropy";
  const first = createProjectApiKey();
  const second = createProjectApiKey();
  const records = new Map([[first.keyPrefix, { id: "101", project_id: "201", key_prefix: first.keyPrefix, key_hash: first.keyHash }],
    [second.keyPrefix, { id: "102", project_id: "202", key_prefix: second.keyPrefix, key_hash: second.keyHash }]]);
  const buckets = new Map();
  const db = {
    async query(sql, args) {
      if (sql.includes("SELECT id, project_id, key_prefix")) return { rows: [records.get(args[0])].filter(Boolean) };
      if (sql.includes("UPDATE api_keys")) return { rows: [{ project_id: records.get("ad_live_unused")?.project_id ?? (args[0] === "101" ? "201" : "202") }] };
      if (sql.includes("INSERT INTO rate_limit_buckets")) {
        const [scope, keyHash] = args;
        const key = `${scope}:${Buffer.from(keyHash).toString("hex")}`;
        const count = (buckets.get(key) ?? 0) + 1;
        buckets.set(key, count);
        return { rows: [{ hit_count: count, window_ends_at: new Date(Date.now() + 60_000) }] };
      }
      throw new Error("Unexpected query in ingest test");
    },
  };
  const middleware = createIngestAuthentication(db, secret);
  async function send(key) {
    const req = { get: (name) => name.toLowerCase() === "authorization" ? `Bearer ${key}` : undefined };
    let status = 200;
    let body;
    const res = { set() {}, status(value) { status = value; return this; }, json(value) { body = value; return this; } };
    let proceeded = false;
    await middleware(req, res, () => { proceeded = true; });
    return { status, body, proceeded };
  }
  for (let count = 0; count < 600; count += 1) assert.equal((await send(first.key)).proceeded, true);
  const limited = await send(first.key);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error, "rate_limited");
  assert.equal((await send(second.key)).proceeded, true);
});
