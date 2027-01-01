import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-request-tests-token-secret-32-bytes";
const projectId = "456";
const calls = [];
const db = {
  async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes("SELECT id FROM projects")) return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
    if (sql.includes("COUNT(*)::int AS total")) return { rows: [{ total: 101 }] };
    if (sql.includes("FROM request_logs WHERE")) {
      return { rows: [{ id: "98765", method: "GET", route: "/users/:id", status_code: 200, response_time_ms: 12.4, created_at: "2026-01-01T12:00:00.000Z" }] };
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

test("project requests require login and enforce project ownership", async (t) => {
  const origin = await startApp(t);
  const unauthorized = await fetch(`${origin}/v1/projects/${projectId}/requests`);
  assert.equal(unauthorized.status, 401);
  const otherOwner = await fetch(`${origin}/v1/projects/${projectId}/requests`, {
    headers: { Authorization: `Bearer ${createAccessToken("2", tokenSecret)}` },
  });
  assert.equal(otherOwner.status, 404);
  assert.deepEqual(await otherOwner.json(), { error: "project_not_found" });
});

test("project requests filter by method, status, and route and return 50-row newest-first pages", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const response = await fetch(`${origin}/v1/projects/${projectId}/requests?page=2&method=get&status=200&route=users`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.page, 2);
  assert.equal(body.page_size, 50);
  assert.equal(body.total, 101);
  assert.equal(body.total_pages, 3);
  assert.deepEqual(body.requests[0], {
    id: "98765", method: "GET", route: "/users/:id", status_code: 200,
    response_time_ms: 12.4, created_at: "2026-01-01T12:00:00.000Z",
  });
  const countQuery = calls.find((call) => call.sql.includes("COUNT(*)::int AS total"));
  const pageQuery = calls.find((call) => call.sql.includes("ORDER BY created_at DESC, id DESC"));
  assert.deepEqual(countQuery.values, [projectId, "GET", 200, "%users%"]);
  assert.match(pageQuery.sql, /ORDER BY created_at DESC, id DESC/);
  assert.deepEqual(pageQuery.values, [projectId, "GET", 200, "%users%", 50, 50]);
});

test("project requests ignore dashboard ranges and return page one newest-first", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const response = await fetch(`${origin}/v1/projects/${projectId}/requests?page=1&range=7%20days`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.page, 1);
  assert.equal(body.page_size, 50);
  assert.equal(body.requests[0].created_at, "2026-01-01T12:00:00.000Z");
  const pageQuery = calls.find((call) => call.sql.includes("ORDER BY created_at DESC, id DESC"));
  assert.match(pageQuery.sql, /LIMIT \$2 OFFSET \$3/);
  assert.deepEqual(pageQuery.values, [projectId, 50, 0]);
});

test("project requests reject invalid filters before querying", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const response = await fetch(`${origin}/v1/projects/${projectId}/requests?page=0&status=99`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_page" });
  assert.equal(calls.length, 0);
});
