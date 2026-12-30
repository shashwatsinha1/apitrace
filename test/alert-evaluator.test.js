import assert from "node:assert/strict";
import test from "node:test";
import { createAlertEvaluator } from "../lib/alerts.js";

const baseRule = {
  id: "11", project_id: "22", metric: "error_rate", threshold: 10,
  window_minutes: 5, minimum_request_count: 5, enabled: true,
};

function createFakeDb(rules = [baseRule]) {
  const events = new Map();
  const stats = new Map();
  const failedRules = new Set();
  let nextEventId = 1;
  const db = {
    async query(sql) {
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
            if (failedRules.has(rule?.id)) throw Object.assign(new Error("query failed"), { code: "TEST_FAILURE" });
            return { rows: [stats.get(rule.id) ?? { request_count: 0, error_rate: 0, p95_latency: 0 }] };
          }
          if (sql.includes("SELECT id FROM alert_events")) {
            const event = events.get(values[0]);
            return { rows: event && !event.resolved_at ? [{ id: event.id }] : [] };
          }
          if (sql.includes("INSERT INTO alert_events")) {
            const ruleId = values[1];
            if (!events.has(ruleId) || events.get(ruleId).resolved_at) {
              events.set(ruleId, { id: String(nextEventId++), observed_value: values[6], request_count: values[7], resolved_at: null });
            }
            return { rows: [] };
          }
          if (sql.includes("UPDATE alert_events SET resolved_at = now()")) {
            const event = events.get([...events.entries()].find(([, item]) => item.id === values[2])?.[0]);
            if (event) { event.resolved_at = true; event.resolved_reason = "recovered"; event.observed_value = values[0]; event.request_count = values[1]; }
            return { rows: [] };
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
  return { db, events, stats, failedRules };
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
