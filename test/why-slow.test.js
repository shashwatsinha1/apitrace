import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-why-slow-tests-token-secret-32-bytes";
const projectId = "321";

function createDb(comparisonRows = [], bucketRows = [], deployRows = []) {
  const calls = [];
  return {
    calls,
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("SELECT id FROM projects")) {
        return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
      }
      if (sql.includes("AS current_requests")) return { rows: comparisonRows };
      if (sql.includes("AS bucket_p95_ms")) return { rows: bucketRows };
      if (sql.includes("FROM deploy_markers")) return { rows: deployRows };
      throw new Error("Unexpected query");
    },
  };
}

async function startApp(t, db) {
  const server = createMonitorApp({ db, tokenSecret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function slowFixture() {
  return createDb([
    {
      method: "GET", route: "/slow", current_requests: 12, previous_requests: 10,
      current_errors: 3, previous_errors: 1, current_p95_ms: 305, previous_p95_ms: 200,
    },
    {
      method: "POST", route: "/steady", current_requests: 20, previous_requests: 10,
      current_errors: 1, previous_errors: 1, current_p95_ms: 350, previous_p95_ms: 300,
    },
    {
      method: "GET", route: "/percentage-only", current_requests: 12, previous_requests: 10,
      current_errors: 0, previous_errors: 0, current_p95_ms: 130, previous_p95_ms: 50,
    },
    {
      method: "GET", route: "/delta-only", current_requests: 12, previous_requests: 10,
      current_errors: 0, previous_errors: 0, current_p95_ms: 390, previous_p95_ms: 300,
    },
    {
      method: "GET", route: "/low-volume", current_requests: 9, previous_requests: 10,
      current_errors: 0, previous_errors: 0, current_p95_ms: 900, previous_p95_ms: 100,
    },
  ], [
    { method: "GET", route: "/slow", bucket_start: "2026-04-03T12:00:00.000Z", bucket_p95_ms: 250 },
    { method: "GET", route: "/slow", bucket_start: "2026-04-03T12:05:00.000Z", bucket_p95_ms: 305 },
    { method: "POST", route: "/steady", bucket_start: "2026-04-03T12:00:00.000Z", bucket_p95_ms: 350 },
  ], [{ version: "v2.4.0", deployed_at: "2026-04-03T12:04:00.000Z" }]);
}

test("why-slow requires login and verifies project ownership", async (t) => {
  const db = createDb();
  const origin = await startApp(t, db);
  assert.equal((await fetch(`${origin}/v1/projects/${projectId}/why-slow`)).status, 401);
  const response = await fetch(`${origin}/v1/projects/${projectId}/why-slow`, {
    headers: { Authorization: `Bearer ${createAccessToken("2", tokenSecret)}` },
  });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "project_not_found" });
  assert.equal(db.calls.length, 1);
});

test("why-slow reports qualifying p95 rises, error-rate changes, and first threshold bucket", async (t) => {
  const db = slowFixture();
  const origin = await startApp(t, db);
  const response = await fetch(`${origin}/v1/projects/${projectId}/why-slow?range=Last%20hour`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    range: "Last hour",
    eligible_endpoint_count: 4,
    slower_endpoints: [{
      method: "GET",
      route: "/slow",
      request_count_before: 10,
      request_count_now: 12,
      p95_before_ms: 200,
      p95_now_ms: 305,
      p95_change_percent: 52.5,
      error_rate_before: 10,
      error_rate_now: 25,
      errors_also_rose: true,
      rise_started_at: "2026-04-03T12:05:00.000Z",
      rise_after_deploy_version: "v2.4.0",
    }],
  });
  assert.deepEqual(db.calls[1].values, [projectId, "1 hour"]);
  assert.deepEqual(db.calls[2].values, [projectId, "1 hour", "5 minutes"]);
  assert.deepEqual(db.calls[3].values, [projectId, "1 hour"]);
});

test("why-slow distinguishes insufficient data and rejects invalid ranges and project IDs", async (t) => {
  const db = createDb([
    { method: "GET", route: "/few", current_requests: 9, previous_requests: 10, current_errors: 0, previous_errors: 0, current_p95_ms: 500, previous_p95_ms: 100 },
  ]);
  const origin = await startApp(t, db);
  const token = createAccessToken("1", tokenSecret);
  const notEnough = await fetch(`${origin}/v1/projects/${projectId}/why-slow`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.deepEqual(await notEnough.json(), { range: "24 hours", eligible_endpoint_count: 0, slower_endpoints: [] });

  const invalidRange = await fetch(`${origin}/v1/projects/${projectId}/why-slow?range=year`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(invalidRange.status, 400);
  assert.deepEqual(await invalidRange.json(), { error: "invalid_time_range" });

  const invalidId = await fetch(`${origin}/v1/projects/not-an-id/why-slow`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(invalidId.status, 400);
  assert.deepEqual(await invalidId.json(), { error: "invalid_project_id" });
});

test("why-slow returns an empty slower list when eligible endpoints miss either threshold", async (t) => {
  const db = createDb([
    { method: "GET", route: "/just-under", current_requests: 12, previous_requests: 11, current_errors: 0, previous_errors: 0, current_p95_ms: 299, previous_p95_ms: 200 },
  ]);
  const origin = await startApp(t, db);
  const response = await fetch(`${origin}/v1/projects/${projectId}/why-slow?range=24%20hours`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.eligible_endpoint_count, 1);
  assert.deepEqual(body.slower_endpoints, []);
  assert.equal(db.calls.length, 2);
});

test("why-slow maps every dashboard range to an equal-length comparison and bucket size", async (t) => {
  const cases = [
    ["Last hour", "1 hour", "5 minutes"],
    ["24 hours", "24 hours", "1 hour"],
    ["7 days", "7 days", "6 hours"],
    ["30 days", "30 days", "1 day"],
  ];
  const token = createAccessToken("1", tokenSecret);
  for (const [range, interval, bucket] of cases) {
    const db = createDb([{
      method: "GET", route: "/range", current_requests: 10, previous_requests: 10,
      current_errors: 0, previous_errors: 0, current_p95_ms: 300, previous_p95_ms: 200,
    }], [{ method: "GET", route: "/range", bucket_start: "2026-04-03T12:00:00.000Z", bucket_p95_ms: 300 }], [
      { version: "matching-deploy", deployed_at: "2026-04-03T11:45:00.000Z" },
    ]);
    const origin = await startApp(t, db);
    const response = await fetch(`${origin}/v1/projects/${projectId}/why-slow?range=${encodeURIComponent(range)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.range, range);
    assert.deepEqual(db.calls[1].values, [projectId, interval]);
    assert.deepEqual(db.calls[2].values, [projectId, interval, bucket]);
    if (range === "Last hour" || range === "24 hours") {
      assert.deepEqual(db.calls[3].values, [projectId, interval]);
      assert.equal(body.slower_endpoints[0].rise_after_deploy_version, "matching-deploy");
    } else {
      assert.equal(db.calls.length, 3);
      assert.equal(body.slower_endpoints[0].rise_after_deploy_version, null);
    }
  }
});

test("why-slow associates the nearest deploy only when the first bucket follows it by at most 30 minutes", async (t) => {
  const token = createAccessToken("1", tokenSecret);
  for (const [range, bucketStart, deployAt, expected] of [
    ["Last hour", "2026-04-03T12:30:00.000Z", "2026-04-03T12:00:00.000Z", "at-boundary"],
    ["24 hours", "2026-04-03T12:30:00.001Z", "2026-04-03T12:00:00.000Z", null],
    ["Last hour", "2026-04-03T12:00:00.000Z", "2026-04-03T12:01:00.000Z", "older"],
  ]) {
    const db = createDb([{
      method: "GET", route: "/range", current_requests: 10, previous_requests: 10,
      current_errors: 0, previous_errors: 0, current_p95_ms: 300, previous_p95_ms: 200,
    }], [{ method: "GET", route: "/range", bucket_start: bucketStart, bucket_p95_ms: 300 }], [
      { version: "older", deployed_at: "2026-04-03T11:55:00.000Z" },
      { version: "at-boundary", deployed_at: deployAt },
    ]);
    const origin = await startApp(t, db);
    const response = await fetch(`${origin}/v1/projects/${projectId}/why-slow?range=${encodeURIComponent(range)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).slower_endpoints[0].rise_after_deploy_version, expected);
  }
});
