import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-endpoint-tests-token-secret-32-bytes";
const projectId = "789";
const calls = [];
const db = {
  async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes("SELECT id FROM projects")) return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
    if (sql.includes("percentile_cont(0.99)")) {
      return { rows: [{
        method: "GET", route: "/users/:id", request_count: 12, error_count: 1,
        error_rate: 8.33, avg_ms: 80.5, p50_ms: 45.2, p95_ms: 180.3, p99_ms: 220.1,
      }] };
    }
    throw new Error("Unexpected query");
  },
};

async function startApp(t) {
  const server = createMonitorApp({ db, tokenSecret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("project endpoints require login and enforce ownership", async (t) => {
  const origin = await startApp(t);
  assert.equal((await fetch(`${origin}/v1/projects/${projectId}/endpoints`)).status, 401);
  const response = await fetch(`${origin}/v1/projects/${projectId}/endpoints`, {
    headers: { Authorization: `Bearer ${createAccessToken("2", tokenSecret)}` },
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "project_not_found" });
});

test("project endpoints return grouped latency metrics for each supported range", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const token = createAccessToken("1", tokenSecret);
  const ranges = [["Last hour", "1 hour"], ["24 hours", "24 hours"], ["7 days", "7 days"], ["30 days", "30 days"]];
  for (const [range, interval] of ranges) {
    const response = await fetch(`${origin}/v1/projects/${projectId}/endpoints?range=${encodeURIComponent(range)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.range, range);
    assert.deepEqual(body.endpoints[0], {
      method: "GET", route: "/users/:id", request_count: 12, error_count: 1,
      error_rate: 8.33, avg_ms: 80.5, p50_ms: 45.2, p95_ms: 180.3, p99_ms: 220.1,
    });
    assert.deepEqual(calls.at(-1).values, [projectId, interval]);
  }
});

test("project endpoints reject unsupported ranges and invalid project IDs", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const token = createAccessToken("1", tokenSecret);
  const invalidRange = await fetch(`${origin}/v1/projects/${projectId}/endpoints?range=year`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(invalidRange.status, 400);
  assert.deepEqual(await invalidRange.json(), { error: "invalid_time_range" });
  const invalidId = await fetch(`${origin}/v1/projects/invalid/endpoints`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(invalidId.status, 400);
  assert.deepEqual(await invalidId.json(), { error: "invalid_project_id" });
  assert.equal(calls.length, 0);
});
