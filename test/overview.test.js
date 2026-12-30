import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-overview-tests-token-secret-32-bytes";
const projectId = "123";
const requests = [];
const db = {
  async query(sql, values) {
    requests.push({ sql, values });
    if (sql.includes("SELECT id FROM projects")) {
      return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
    }
    if (sql.includes("AS total_requests")) {
      return { rows: [{ total_requests: 25, error_count: 2, error_rate: 8, average_latency_ms: 42.4 }] };
    }
    if (sql.includes("generate_series")) {
      const bucketCount = { "5 minutes": 12, "1 hour": 24, "6 hours": 28, "1 day": 30 }[values[2]];
      return { rows: Array.from({ length: bucketCount }, (_, index) => ({ hour: new Date(Date.UTC(2026, 0, 1, index)).toISOString(), total: index, errors: index % 5 })) };
    }
    if (sql.includes("LIMIT 10")) {
      return { rows: [{ method: "POST", route: "/checkout", total: 4, errors: 1, avg_ms: 120.5 }] };
    }
    throw new Error("Unexpected query");
  },
};

test("project overview is authenticated, ownership-scoped, and returns summary, hourly volume, and slow endpoints", async (t) => {
  const app = createMonitorApp({ db, tokenSecret });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tokenA = createAccessToken("1", tokenSecret);
  const tokenB = createAccessToken("2", tokenSecret);

  const unauthorized = await fetch(`${origin}/v1/projects/${projectId}/overview`);
  assert.equal(unauthorized.status, 401);

  const otherOwner = await fetch(`${origin}/v1/projects/${projectId}/overview`, {
    headers: { Authorization: `Bearer ${tokenB}` },
  });
  assert.equal(otherOwner.status, 404);
  assert.deepEqual(await otherOwner.json(), { error: "project_not_found" });

  requests.length = 0;
  const response = await fetch(`${origin}/v1/projects/${projectId}/overview`, {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.range, "24 hours");
  assert.deepEqual(body.summary, { total_requests: 25, error_count: 2, error_rate: 8, average_latency_ms: 42.4 });
  assert.equal(body.hourly_requests.length, 24);
  assert.deepEqual(body.hourly_requests[5], { hour: new Date(Date.UTC(2026, 0, 1, 5)).toISOString(), total: 5, errors: 0 });
  assert.deepEqual(body.slowest_endpoints, [{ method: "POST", route: "/checkout", total: 4, errors: 1, avg_ms: 120.5 }]);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[0].values, [projectId, "1"]);
  assert.deepEqual(requests[1].values, [projectId, "24 hours"]);
  assert.deepEqual(requests[2].values, [projectId, "24 hours", "1 hour"]);
  assert.deepEqual(requests[3].values, [projectId, "24 hours"]);
  assert.equal(requests.slice(1).every((query) => query.values[0] === projectId), true);
});

test("project overview applies each selected range to summaries, slowest endpoints, and bucket intervals", async (t) => {
  const app = createMonitorApp({ db, tokenSecret });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const token = createAccessToken("1", tokenSecret);
  const ranges = [
    ["Last hour", "1 hour", "5 minutes", 12],
    ["24 hours", "24 hours", "1 hour", 24],
    ["7 days", "7 days", "6 hours", 28],
    ["30 days", "30 days", "1 day", 30],
  ];

  for (const [range, interval, bucket, count] of ranges) {
    requests.length = 0;
    const response = await fetch(`${origin}/v1/projects/${projectId}/overview?range=${encodeURIComponent(range)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.range, range);
    assert.equal(body.hourly_requests.length, count);
    assert.deepEqual(requests[1].values, [projectId, interval]);
    assert.deepEqual(requests[2].values, [projectId, interval, bucket]);
    assert.deepEqual(requests[3].values, [projectId, interval]);
  }
});

test("project overview rejects malformed project IDs without querying the database", async (t) => {
  requests.length = 0;
  const app = createMonitorApp({ db, tokenSecret });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/projects/not-an-id/overview`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_project_id" });
  assert.equal(requests.length, 0);
});

test("project overview rejects unsupported ranges without querying the database", async (t) => {
  requests.length = 0;
  const app = createMonitorApp({ db, tokenSecret });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/projects/${projectId}/overview?range=year`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_time_range" });
  assert.equal(requests.length, 0);
});
