import assert from "node:assert/strict";
import test from "node:test";
import { createAlertEvaluator } from "../lib/alerts.js";
import { createWebhookCipher } from "../lib/webhook-crypto.js";

const baseRule = {
  id: "11", project_id: "22", metric: "error_rate", threshold: 10,
  window_minutes: 5, minimum_request_count: 5, enabled: true,
};

function createFakeDb(rules = [baseRule]) {
  const events = new Map();
  const stats = new Map();
  const failedRules = new Set();
  const projects = new Map([["22", { name: "<Payments & API>", slack_webhook_encrypted: null }]]);
  let nextEventId = 1;
  const db = {
    async query(sql) {
      if (sql.includes("SELECT name, slack_webhook_encrypted FROM projects")) return { rows: projects.has("22") ? [projects.get("22")] : [] };
      if (sql.includes("SELECT id, project_id FROM alert_rules")) return { rows: rules.filter((rule) => rule.enabled) };
      throw new Error("Unexpected pool query");
    },
    async connect() {
      return {
        async query(sql, values = []) {
          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [] };
          if (sql.includes("FROM alert_rules WHERE id = $1")) {
            const rule = rules.find((item) => item.id === values[0] && item.project_id === values[1] && item.enabled);
            return { rows: rule ? [rule] : [] };
          }
          if (sql.includes("SELECT COUNT(*)::int AS request_count")) {
            const rule = rules.find((item) => item.project_id === values[0]);
            const statsKey = `${rule?.id}:${values[2] ?? "project"}:${values[3] ?? ""}`;
            if (failedRules.has(rule?.id)) throw Object.assign(new Error("query failed"), { code: "TEST_FAILURE" });
            return { rows: [stats.get(statsKey) ?? stats.get(rule.id) ?? { request_count: 0, error_rate: 0, p95_latency: 0 }] };
          }
          if (sql.includes("SELECT id FROM alert_events")) {
            const event = events.get(values[0]);
            return { rows: event && !event.resolved_at ? [{ id: event.id }] : [] };
          }
          if (sql.includes("INSERT INTO alert_events")) {
            const ruleId = values[1];
            let inserted;
            if (!events.has(ruleId) || events.get(ruleId).resolved_at) {
              inserted = { id: String(nextEventId++), project_id: values[0], metric: values[2], threshold: values[3], window_minutes: values[4], endpoint_method: values[6], endpoint_route: values[7], observed_value: values[8], request_count: values[9], resolved_at: null };
              events.set(ruleId, inserted);
            }
            return { rows: inserted ? [inserted] : [] };
          }
          if (sql.includes("UPDATE alert_events SET resolved_at = now()")) {
            const event = events.get([...events.entries()].find(([, item]) => item.id === values[2])?.[0]);
            if (event) { event.resolved_at = true; event.resolved_reason = "recovered"; event.observed_value = values[0]; event.request_count = values[1]; }
            return { rows: event ? [{ ...event }] : [] };
          }
          if (sql.includes("UPDATE alert_events SET observed_value")) {
            const event = events.get([...events.entries()].find(([, item]) => item.id === values[2])?.[0]);
            if (event) { event.observed_value = values[0]; event.request_count = values[1]; }
            return { rows: [] };
          }
          throw new Error(`Unexpected client query: ${sql}`);
        },
        release() {},
      };
    },
  };
  return { db, events, stats, failedRules, projects };
}

test("alert evaluator fires once, leaves open alerts untouched below minimum, and resolves on recovery", async () => {
  const fake = createFakeDb();
  const evaluator = createAlertEvaluator(fake.db, { onRuleError: () => assert.fail("rule should evaluate") });
  fake.stats.set(baseRule.id, { request_count: 6, error_rate: 12, p95_latency: 100 });
  await evaluator.runOnce();
  assert.equal(fake.events.size, 1);
  const event = fake.events.get(baseRule.id);
  assert.equal(event.observed_value, 12);
  await evaluator.runOnce();
  assert.equal(fake.events.size, 1);

  fake.stats.set(baseRule.id, { request_count: 4, error_rate: 2, p95_latency: 20 });
  await evaluator.runOnce();
  assert.equal(fake.events.get(baseRule.id).resolved_at, null);

  fake.stats.set(baseRule.id, { request_count: 6, error_rate: 10, p95_latency: 20 });
  await evaluator.runOnce();
  assert.equal(fake.events.get(baseRule.id).resolved_reason, "recovered");
});

test("Slack sends once on firing and once on recovery, and is disabled without a webhook", async () => {
  const fake = createFakeDb();
  const calls = [];
  const webhookCipher = createWebhookCipher(Buffer.alloc(32, 7));
  fake.projects.get("22").slack_webhook_encrypted = webhookCipher.encrypt("22", "https://hooks.slack.com/services/T/B/secret");
  const evaluator = createAlertEvaluator(fake.db, {
    webhookCipher,
    fetchImpl: async (url, options) => { calls.push({ url, body: JSON.parse(options.body) }); return { ok: true }; },
    onRuleError: () => assert.fail("rule should evaluate"),
  });
  fake.stats.set(baseRule.id, { request_count: 6, error_rate: 12, p95_latency: 100 });
  await evaluator.runOnce();
  await evaluator.runOnce();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  assert.match(calls[0].body.text, /FIRING/);
  assert.match(calls[0].body.text, /&lt;Payments &amp; API&gt;/);
  fake.stats.set(baseRule.id, { request_count: 6, error_rate: 2, p95_latency: 20 });
  await evaluator.runOnce();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.match(calls[1].body.text, /RESOLVED/);

  const disabled = createFakeDb();
  disabled.stats.set(baseRule.id, { request_count: 6, error_rate: 20, p95_latency: 1 });
  await createAlertEvaluator(disabled.db, { fetchImpl: () => assert.fail("fetch must not run when unset") }).runOnce();
});

test("Slack failures and slow requests do not hold up alert evaluation", async () => {
  const fake = createFakeDb();
  fake.stats.set(baseRule.id, { request_count: 6, error_rate: 20, p95_latency: 100 });
  const evaluator = createAlertEvaluator(fake.db, {
    webhookCipher: createWebhookCipher(Buffer.alloc(32, 8)),
    fetchImpl: () => new Promise(() => {}),
    onRuleError: () => assert.fail("Slack must not fail the evaluator"),
  });
  assert.equal(await evaluator.runOnce(), true);
  assert.equal(fake.events.size, 1);
});

test("alert evaluator does not overlap checks and isolates a failing rule", async () => {
  const rules = [baseRule, { ...baseRule, id: "12", project_id: "23" }];
  const fake = createFakeDb(rules);
  fake.stats.set(baseRule.id, { request_count: 6, error_rate: 20, p95_latency: 100 });
  fake.stats.set("12", { request_count: 6, error_rate: 20, p95_latency: 100 });
  fake.failedRules.add(baseRule.id);
  const failed = [];
  const evaluator = createAlertEvaluator(fake.db, { onRuleError: (id) => failed.push(id), onJobError: () => assert.fail("job listing should succeed") });
  await evaluator.runOnce();
  assert.deepEqual(failed, [baseRule.id]);
  assert.equal(fake.events.has("12"), true);

  let release;
  let listCount = 0;
  const slowDb = { query: () => { listCount += 1; return new Promise((resolve) => { release = () => resolve({ rows: [] }); }); } };
  const slowEvaluator = createAlertEvaluator(slowDb, { onJobError: () => assert.fail("job should succeed") });
  const first = slowEvaluator.runOnce();
  assert.equal(await slowEvaluator.runOnce(), false);
  assert.equal(listCount, 1);
  release();
  assert.equal(await first, true);
});

test("endpoint alert evaluation filters requests and snapshots the endpoint in events", async () => {
  const endpointRule = { ...baseRule, endpoint_method: "GET", endpoint_route: "/payments/:id" };
  const fake = createFakeDb([endpointRule]);
  const targeted = `${endpointRule.id}:GET:${endpointRule.endpoint_route}`;
  fake.stats.set(targeted, { request_count: 7, error_rate: 15, p95_latency: 120 });
  const cipher = createWebhookCipher(Buffer.alloc(32, 5));
  fake.projects.get("22").slack_webhook_encrypted = cipher.encrypt("22", "https://hooks.slack.com/services/T/B/endpoint");
  const messages = [];
  let aggregateValues;
  const originalConnect = fake.db.connect;
  fake.db.connect = async () => {
    const client = await originalConnect();
    const query = client.query;
    client.query = async (sql, values) => {
      if (sql.includes("SELECT COUNT(*)::int AS request_count")) aggregateValues = values;
      return query(sql, values);
    };
    return client;
  };
  await createAlertEvaluator(fake.db, {
    webhookCipher: cipher,
    fetchImpl: async (_url, options) => { messages.push(JSON.parse(options.body).text); return { ok: true }; },
    onRuleError: () => assert.fail("targeted rule should evaluate"),
  }).runOnce();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(aggregateValues, [baseRule.project_id, baseRule.window_minutes, "GET", "/payments/:id"]);
  const event = fake.events.get(baseRule.id);
  assert.equal(event.endpoint_method, "GET");
  assert.equal(event.endpoint_route, "/payments/:id");
  assert.equal(event.observed_value, 15);
  assert.match(messages[0], /GET \/payments\/:id/);
});
