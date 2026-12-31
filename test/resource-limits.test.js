import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createProjectApiKey } from "../lib/api-keys.js";
import { LIMITS } from "../lib/limits.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-resource-limits-test-secret";

async function listen(t, db) {
  const server = createMonitorApp({ db, tokenSecret, webhookCipher: null }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("creation endpoints block only new resources after their configured caps", async (t) => {
  const inserts = [];
  const db = {
    async query() { throw new Error("unexpected pool query"); },
    async connect() {
      return {
        async query(sql) {
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
          if (sql.includes("FROM users WHERE id")) return { rows: [{ id: "1" }] };
          if (sql.includes("COUNT(*)::int AS count FROM projects")) return { rows: [{ count: LIMITS.projectsPerUser }] };
          if (sql.includes("FROM projects WHERE id") && sql.includes("FOR UPDATE")) return { rows: [{ id: "42" }] };
          if (sql.includes("COUNT(*)::int AS count FROM api_keys")) return { rows: [{ count: LIMITS.activeApiKeysPerProject }] };
          if (sql.includes("COUNT(*)::int AS count FROM alert_rules")) return { rows: [{ count: LIMITS.enabledAlertRulesPerProject }] };
          if (sql.startsWith("INSERT INTO")) inserts.push(sql);
          throw new Error(`Unexpected query: ${sql}`);
        },
        release() {},
      };
    },
  };
  const origin = await listen(t, db);
  const headers = { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}`, "Content-Type": "application/json" };
  const project = await fetch(`${origin}/v1/projects`, { method: "POST", headers, body: JSON.stringify({ name: "Too many" }) });
  const key = await fetch(`${origin}/v1/projects/42/keys`, { method: "POST", headers, body: JSON.stringify({ name: "Too many" }) });
  const rule = await fetch(`${origin}/v1/projects/42/alerts`, { method: "POST", headers, body: JSON.stringify({ metric: "error_rate", threshold: 5, window_minutes: 5, minimum_request_count: 1 }) });
  assert.equal(project.status, 409);
  assert.deepEqual(await project.json(), { error: "project_limit_reached" });
  assert.equal(key.status, 409);
  assert.deepEqual(await key.json(), { error: "api_key_limit_reached" });
  assert.equal(rule.status, 409);
  assert.deepEqual(await rule.json(), { error: "alert_rule_limit_reached" });
  assert.deepEqual(inserts, []);
});

test("daily project ingest quota is atomic and returns a retry time at UTC midnight", async (t) => {
  const apiKey = createProjectApiKey();
  let used = LIMITS.logsPerProjectPerUtcDay - 2;
  let inserted = 0;
  const db = {
    async query(sql, values = []) {
      if (sql.includes("SELECT id, project_id, key_prefix, key_hash FROM api_keys")) {
        return { rows: values[0] === apiKey.keyPrefix ? [{ id: "8", project_id: "42", key_prefix: apiKey.keyPrefix, key_hash: apiKey.keyHash }] : [] };
      }
      if (sql.includes("UPDATE api_keys SET last_used_at")) return { rows: [{ project_id: "42" }] };
      if (sql.includes("INSERT INTO rate_limit_buckets")) return { rows: [{ hit_count: 1, window_ends_at: new Date(Date.now() + 60_000) }] };
      throw new Error(`Unexpected pool query: ${sql}`);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
          if (sql.includes("INSERT INTO project_daily_ingest_usage")) {
            if (used + values[1] > values[2]) return { rows: [] };
            used += values[1];
            return { rows: [{ logs_used: used }] };
          }
          if (sql.includes("INSERT INTO request_logs")) { inserted += values[1].length; return { rows: [] }; }
          throw new Error(`Unexpected client query: ${sql}`);
        },
        release() {},
      };
    },
  };
  const origin = await listen(t, db);
  const send = (count) => fetch(`${origin}/v1/ingest`, {
    method: "POST", headers: { Authorization: `Bearer ${apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify(Array.from({ length: count }, () => ({ method: "GET", route: "/items", status: 200, ms: 1 }))),
  });
  assert.equal((await send(2)).status, 202);
  const limited = await send(1);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: "daily_project_quota_exceeded" });
  assert.ok(Number(limited.headers.get("Retry-After")) > 0);
  assert.equal(used, LIMITS.logsPerProjectPerUtcDay);
  assert.equal(inserted, 2);
});
