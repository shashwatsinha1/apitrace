import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createProjectApiKey } from "../lib/api-keys.js";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-deploy-marker-test-secret-32-bytes";
const projectId = "321";

function createDb({ markerCount = 0, rateHitCount = 1, owned = true } = {}) {
  const apiKey = createProjectApiKey();
  const calls = [];
  const inserted = [];
  const db = {
    calls,
    inserted,
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("SELECT id, project_id, key_prefix, key_hash FROM api_keys")) {
        return { rows: values[0] === apiKey.keyPrefix ? [{
          id: "9001", project_id: projectId, key_prefix: apiKey.keyPrefix, key_hash: apiKey.keyHash,
        }] : [] };
      }
      if (sql.includes("UPDATE api_keys SET last_used_at")) return { rows: [{ project_id: projectId }] };
      if (sql.includes("INSERT INTO rate_limit_buckets")) {
        return { rows: [{ hit_count: rateHitCount, window_ends_at: new Date(Date.now() + 60_000) }] };
      }
      if (sql.includes("SELECT id FROM projects WHERE id = $1 AND user_id = $2")) {
        return { rows: owned && values[1] === "1" ? [{ id: values[0] }] : [] };
      }
      if (sql.includes("FROM deploy_markers") && sql.includes("deployed_at >= now() - $2::interval")) {
        return { rows: [{ id: "1", version: "v1.2.3", note: "release", deployed_at: new Date().toISOString() }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    async connect() {
      return {
        async query(sql, values = []) {
          calls.push({ sql, values });
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
          if (sql.includes("SELECT id FROM projects WHERE id = $1 FOR UPDATE")) {
            return { rows: values[0] === projectId ? [{ id: projectId }] : [] };
          }
          if (sql.includes("SELECT COUNT(*)::int AS count FROM deploy_markers")) {
            return { rows: [{ count: markerCount }] };
          }
          if (sql.includes("INSERT INTO deploy_markers")) {
            inserted.push(values);
            return { rows: [{ id: "10", project_id: values[0], version: values[1], note: values[2], deployed_at: values[3] ?? new Date(), created_at: new Date() }] };
          }
          throw new Error(`Unexpected client query: ${sql}`);
        },
        release() {},
      };
    },
  };
  return { db, apiKey, calls, inserted };
}

async function startApp(t, db) {
  const server = createMonitorApp({ db, tokenSecret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("deploy marker writes use the project from the API key and validate optional fields", async (t) => {
  const fixture = createDb();
  const origin = await startApp(t, fixture.db);
  const response = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ project_id: "999", version: " v1.2.3 ", note: " release ", deployed_at: "2026-04-03T12:00:00Z" }),
  });
  assert.equal(response.status, 201);
  assert.equal(fixture.inserted.length, 1);
  assert.deepEqual(fixture.inserted[0], ["321", "v1.2.3", "release", new Date("2026-04-03T12:00:00Z")]);
  assert.equal((await response.json()).deploy.project_id, "321");

  const invalidVersion = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "x".repeat(65) }),
  });
  assert.equal(invalidVersion.status, 400);

  const invalidNote = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "v1", note: "x".repeat(201) }),
  });
  assert.equal(invalidNote.status, 400);

  const invalidTimestamp = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "v1", deployed_at: "yesterday" }),
  });
  assert.equal(invalidTimestamp.status, 400);

  const invalidCalendarDate = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "v1", deployed_at: "2026-02-30T12:00:00Z" }),
  });
  assert.equal(invalidCalendarDate.status, 400);
});

test("deploy marker endpoint has its own API-key request limit", async (t) => {
  const fixture = createDb({ rateHitCount: 31 });
  const origin = await startApp(t, fixture.db);
  const response = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "v1" }),
  });
  assert.equal(response.status, 429);
  assert.match(response.headers.get("retry-after") ?? "", /^\d+$/);
  const rateCall = fixture.calls.find((call) => call.sql.includes("INSERT INTO rate_limit_buckets"));
  assert.equal(rateCall.values[0], "deploy_marker_key");
  assert.equal(rateCall.values[2], 60);
  assert.equal(fixture.calls.some((call) => call.sql.includes("INSERT INTO deploy_markers")), false);
});

test("deploy marker daily cap returns Retry-After and does not insert", async (t) => {
  const fixture = createDb({ markerCount: 50 });
  const origin = await startApp(t, fixture.db);
  const response = await fetch(`${origin}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${fixture.apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "v1" }),
  });
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { error: "deploy_marker_daily_limit_reached" });
  assert.match(response.headers.get("retry-after") ?? "", /^\d+$/);
  assert.equal(fixture.inserted.length, 0);
});

test("project deploy history validates range and enforces login and ownership", async (t) => {
  const fixture = createDb();
  const origin = await startApp(t, fixture.db);
  assert.equal((await fetch(`${origin}/v1/projects/${projectId}/deploys`)).status, 401);

  const otherOwner = await fetch(`${origin}/v1/projects/${projectId}/deploys`, {
    headers: { Authorization: `Bearer ${createAccessToken("2", tokenSecret)}` },
  });
  assert.equal(otherOwner.status, 404);

  const response = await fetch(`${origin}/v1/projects/${projectId}/deploys?range=7%20days`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).deploys[0].version, "v1.2.3");

  const invalidRange = await fetch(`${origin}/v1/projects/${projectId}/deploys?range=year`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(invalidRange.status, 400);
});
