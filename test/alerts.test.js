import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-alert-route-tests-token-secret";
const projectId = "246";
const ruleId = "357";
const calls = [];
const db = {
  async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes("SELECT id FROM projects")) return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
    if (sql.includes("FROM alert_rules WHERE project_id")) return { rows: [] };
    if (sql.includes("FROM alert_events WHERE project_id")) return { rows: [] };
    if (sql.includes("SELECT DISTINCT method, route FROM request_logs")) return { rows: [{ method: "GET", route: "/orders" }] };
    if (sql.includes("INSERT INTO alert_rules")) return { rows: [{
      id: ruleId, project_id: projectId, metric: values[1], threshold: values[2],
      window_minutes: values[3], minimum_request_count: values[4], enabled: true,
    }] };
    throw new Error("Unexpected query");
  },
  async connect() {
    return {
      async query(sql, values) {
        calls.push({ sql, values });
        if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
        if (sql.includes("SELECT 1 FROM request_logs")) return { rows: values[2] === "/orders" ? [{ "?column?": 1 }] : [] };
        if (sql.includes("COUNT(*)::int AS count FROM alert_rules")) return { rows: [{ count: 0 }] };
        if (sql.includes("INSERT INTO alert_rules")) return { rows: [{
          id: ruleId, project_id: projectId, metric: values[1], threshold: values[2],
          window_minutes: values[3], minimum_request_count: values[4], endpoint_method: values[5], endpoint_route: values[6], enabled: true,
        }] };
        if (sql.includes("SELECT id FROM projects")) return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
        if (sql.includes("SELECT id FROM alert_rules")) return { rows: [{ id: ruleId }] };
        if (sql.startsWith("UPDATE alert_rules")) return { rows: [{
          id: ruleId, project_id: projectId, metric: "error_rate", threshold: 5,
          window_minutes: 5, minimum_request_count: 20, enabled: values[0],
        }] };
        return { rows: [] };
      },
      release() {},
    };
  },
};

async function startApp(t) {
  const server = createMonitorApp({ db, tokenSecret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("alert routes authenticate and scope reads and writes to the project owner", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const token = createAccessToken("1", tokenSecret);
  const denied = await fetch(`${origin}/v1/projects/${projectId}/alerts`);
  assert.equal(denied.status, 401);
  const foreign = await fetch(`${origin}/v1/projects/${projectId}/alerts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${createAccessToken("2", tokenSecret)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ metric: "error_rate", threshold: 5, window_minutes: 5, minimum_request_count: 20 }),
  });
  assert.equal(foreign.status, 404);

  const list = await fetch(`${origin}/v1/projects/${projectId}/alerts`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), { rules: [], events: [] });

  const nonFinite = await fetch(`${origin}/v1/projects/${projectId}/alerts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: '{"metric":"error_rate","threshold":1e400,"window_minutes":5,"minimum_request_count":20}',
  });
  assert.equal(nonFinite.status, 400);
  assert.deepEqual(await nonFinite.json(), { error: "invalid_alert_rule" });

  const created = await fetch(`${origin}/v1/projects/${projectId}/alerts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ metric: "error_rate", threshold: 5, window_minutes: 5, minimum_request_count: 20 }),
  });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).rule.id, ruleId);
  const endpoints = await fetch(`${origin}/v1/projects/${projectId}/alert-endpoints`, { headers: { Authorization: `Bearer ${token}` } });
  assert.deepEqual((await endpoints.json()).endpoints, [{ method: "GET", route: "/orders" }]);
  const invalidTarget = await fetch(`${origin}/v1/projects/${projectId}/alerts`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ metric: "error_rate", threshold: 5, window_minutes: 5, minimum_request_count: 20, endpoint_method: "GET" }),
  });
  assert.equal(invalidTarget.status, 400);
  for (const endpoint of [
    { endpoint_method: "get", endpoint_route: "/orders" },
    { endpoint_method: "GET", endpoint_route: "/missing" },
    { endpoint_method: "GET", endpoint_route: "/orders?secret=yes" },
  ]) {
    const invalidEndpoint = await fetch(`${origin}/v1/projects/${projectId}/alerts`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ metric: "error_rate", threshold: 5, window_minutes: 5, minimum_request_count: 20, ...endpoint }),
    });
    assert.equal(invalidEndpoint.status, 400);
    assert.deepEqual(await invalidEndpoint.json(), { error: "invalid_alert_endpoint" });
  }
  const endpointRule = await fetch(`${origin}/v1/projects/${projectId}/alerts`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ metric: "error_rate", threshold: 5, window_minutes: 5, minimum_request_count: 20, endpoint_method: "GET", endpoint_route: "/orders" }),
  });
  assert.equal(endpointRule.status, 201);
  const endpointRuleBody = await endpointRule.json();
  assert.equal(endpointRuleBody.rule.endpoint_method, "GET");
  assert.equal(endpointRuleBody.rule.endpoint_route, "/orders");
  const disabled = await fetch(`${origin}/v1/projects/${projectId}/alerts/${ruleId}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(disabled.status, 200);
  assert.equal((await disabled.json()).rule.enabled, false);
  assert.equal(calls.some((call) => call.sql.includes("resolved_reason = 'disabled'")), true);
});

test("deleting a rule resolves its open alert before deleting the rule in one transaction", async (t) => {
  calls.length = 0;
  const origin = await startApp(t);
  const response = await fetch(`${origin}/v1/projects/${projectId}/alerts/${ruleId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 204);
  const statements = calls.map((call) => call.sql);
  const beginIndex = statements.indexOf("BEGIN");
  const resolveIndex = statements.findIndex((sql) => sql.includes("resolved_reason = 'rule_deleted'"));
  const deleteIndex = statements.findIndex((sql) => sql.startsWith("DELETE FROM alert_rules"));
  const commitIndex = statements.indexOf("COMMIT");
  assert.ok(beginIndex >= 0 && beginIndex < resolveIndex && resolveIndex < deleteIndex && deleteIndex < commitIndex);
});
