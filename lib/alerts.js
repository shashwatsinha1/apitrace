import express from "express";
import { consumeRateLimit, hashRateLimitKey } from "./rate-limit.js";
import { escapeSlackText, isSlackWebhookUrl } from "./webhook-crypto.js";
import { LIMITS } from "./limits.js";
import { logger } from "./logger.js";

const MAX_PG_ID = 9223372036854775807n;
const METRICS = new Set(["error_rate", "p95_latency"]);

function validId(value) {
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) return false;
  try { return BigInt(value) <= MAX_PG_ID; } catch { return false; }
}

function asyncHandler(handler) {
  return (req, res) => Promise.resolve(handler(req, res)).catch(() => {
    if (!res.headersSent) res.status(500).json({ error: "internal_error" });
  });
}

function validRule(input) {
  return input && typeof input === "object" && !Array.isArray(input) &&
    METRICS.has(input.metric) && typeof input.threshold === "number" && Number.isFinite(input.threshold) &&
    input.threshold >= 0 && (input.metric !== "error_rate" || input.threshold <= 100) &&
    Number.isInteger(input.window_minutes) && input.window_minutes >= 1 && input.window_minutes <= 10080 &&
    Number.isInteger(input.minimum_request_count) && input.minimum_request_count >= 1 && input.minimum_request_count <= 2147483647;
}

function endpointTarget(input) {
  const method = input.endpoint_method ?? null;
  const route = input.endpoint_route ?? null;
  if (method === null && route === null) return { valid: true, method: null, route: null };
  const validMethod = typeof method === "string" && method === method.trim() && method === method.toUpperCase() &&
    /^[A-Z][A-Z0-9_-]{0,31}$/.test(method);
  const validRoute = typeof route === "string" && route === route.trim() && route.length <= 2048 &&
    route.startsWith("/") && !/[\u0000-\u0020\u007f?#]/.test(route);
  return { valid: validMethod && validRoute, method, route };
}

export function createAlertRouter(db, { webhookCipher, tokenSecret = process.env.AUTH_TOKEN_SECRET, fetchImpl = globalThis.fetch } = {}) {
  const router = express.Router();
  const notify = createSlackNotifier(db, webhookCipher, fetchImpl);

  router.get("/:projectId/slack-webhook", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    if (!webhookCipher) return res.status(503).json({ error: "slack_settings_unavailable" });
    const owned = await db.query("SELECT id, slack_webhook_encrypted FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
    if (!owned.rows[0]) return res.status(404).json({ error: "project_not_found" });
    return res.json({ configured: Boolean(owned.rows[0].slack_webhook_encrypted) });
  }));

  router.put("/:projectId/slack-webhook", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    if (!webhookCipher) return res.status(503).json({ error: "slack_settings_unavailable" });
    if (!isSlackWebhookUrl(req.body?.url)) return res.status(400).json({ error: "invalid_slack_webhook_url" });
    const owned = await db.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
    if (!owned.rows[0]) return res.status(404).json({ error: "project_not_found" });
    await db.query("UPDATE projects SET slack_webhook_encrypted = $1 WHERE id = $2", [webhookCipher.encrypt(projectId, req.body.url), projectId]);
    return res.json({ configured: true });
  }));

  router.delete("/:projectId/slack-webhook", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    if (!webhookCipher) return res.status(503).json({ error: "slack_settings_unavailable" });
    const result = await db.query("UPDATE projects SET slack_webhook_encrypted = NULL WHERE id = $1 AND user_id = $2 RETURNING id", [projectId, req.auth.id]);
    if (!result.rows[0]) return res.status(404).json({ error: "project_not_found" });
    return res.json({ configured: false });
  }));

  router.post("/:projectId/slack-webhook/test", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    if (!webhookCipher) return res.status(503).json({ error: "slack_settings_unavailable" });
    const project = await db.query("SELECT name, slack_webhook_encrypted FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
    if (!project.rows[0]) return res.status(404).json({ error: "project_not_found" });
    if (!project.rows[0].slack_webhook_encrypted) return res.status(409).json({ error: "slack_webhook_not_configured" });
    const rate = await consumeRateLimit(db, {
      scope: "slack_webhook_test", keyHash: hashRateLimitKey(tokenSecret, "slack_webhook_test", `${req.auth.id}:${projectId}`),
      limit: LIMITS.slackWebhookTestsPerUserProject, windowSeconds: LIMITS.slackWebhookTestWindowSeconds,
    });
    if (!rate.allowed) { res.set("Retry-After", String(rate.retryAfterSeconds)); return res.status(429).json({ error: "rate_limited" }); }
    try {
      const url = webhookCipher.decrypt(projectId, project.rows[0].slack_webhook_encrypted);
      const response = await fetchImpl(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(3000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `ApiTrace Slack test for project ${escapeSlackText(project.rows[0].name)}` }) });
      if (!response.ok) return res.status(502).json({ error: "slack_test_failed" });
      return res.json({ success: true });
    } catch { return res.status(502).json({ error: "slack_test_failed" }); }
  }));

  router.get("/:projectId/alerts", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    const owned = await db.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
    if (owned.rows.length === 0) return res.status(404).json({ error: "project_not_found" });
    const [rules, events] = await Promise.all([
      db.query(
        "SELECT id, project_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route, enabled, created_at, updated_at FROM alert_rules WHERE project_id = $1 ORDER BY created_at DESC, id DESC",
        [projectId],
      ),
      db.query(
        "SELECT id, rule_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route, observed_value, request_count, triggered_at, resolved_at, resolved_reason FROM alert_events WHERE project_id = $1 ORDER BY triggered_at DESC, id DESC LIMIT 100",
        [projectId],
      ),
    ]);
    return res.json({ rules: rules.rows, events: events.rows });
  }));

  router.get("/:projectId/alert-endpoints", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    const owned = await db.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
    if (!owned.rows[0]) return res.status(404).json({ error: "project_not_found" });
    const { rows } = await db.query(
      "SELECT DISTINCT method, route FROM request_logs WHERE project_id = $1 ORDER BY method, route",
      [projectId],
    );
    return res.json({ endpoints: rows });
  }));

  router.post("/:projectId/alerts", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!validId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    if (!validRule(req.body)) return res.status(400).json({ error: "invalid_alert_rule" });
    const target = endpointTarget(req.body);
    if (!target.valid) return res.status(400).json({ error: "invalid_alert_endpoint" });
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const owned = await client.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2 FOR UPDATE", [projectId, req.auth.id]);
      if (!owned.rows[0]) { await client.query("ROLLBACK"); return res.status(404).json({ error: "project_not_found" }); }
      if (target.method !== null) {
        const endpoint = await client.query("SELECT 1 FROM request_logs WHERE project_id = $1 AND method = $2 AND route = $3 LIMIT 1", [projectId, target.method, target.route]);
        if (!endpoint.rows[0]) {
          await client.query("ROLLBACK");
          return res.status(400).json({ error: "invalid_alert_endpoint" });
        }
      }
      const count = await client.query("SELECT COUNT(*)::int AS count FROM alert_rules WHERE project_id = $1 AND enabled = TRUE", [projectId]);
      if (Number(count.rows[0].count) >= LIMITS.enabledAlertRulesPerProject) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "alert_rule_limit_reached" });
      }
      const { rows } = await client.query(
        `INSERT INTO alert_rules (project_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, project_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route, enabled, created_at, updated_at`,
        [projectId, req.body.metric, req.body.threshold, req.body.window_minutes, req.body.minimum_request_count, target.method, target.route],
      );
      await client.query("COMMIT");
      return res.status(201).json({ rule: rows[0] });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }));

  router.patch("/:projectId/alerts/:ruleId", asyncHandler(async (req, res) => {
    const { projectId, ruleId } = req.params;
    if (!validId(projectId) || !validId(ruleId)) return res.status(400).json({ error: "invalid_id" });
    if (typeof req.body?.enabled !== "boolean") return res.status(400).json({ error: "invalid_enabled_value" });
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const owned = await client.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
      if (owned.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "project_not_found" });
      }
      const { rows } = await client.query(
        "UPDATE alert_rules SET enabled = $1, updated_at = now() WHERE id = $2 AND project_id = $3 RETURNING id, project_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route, enabled, created_at, updated_at",
        [req.body.enabled, ruleId, projectId],
      );
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "alert_rule_not_found" });
      }
      let resolvedEvents = [];
      if (!req.body.enabled) {
        const resolved = await client.query(
          "UPDATE alert_events SET resolved_at = now(), resolved_reason = 'disabled' WHERE rule_id = $1 AND resolved_at IS NULL RETURNING project_id, metric, threshold, window_minutes, endpoint_method, endpoint_route, observed_value, request_count",
          [ruleId],
        );
        resolvedEvents = resolved.rows;
      }
      await client.query("COMMIT");
      for (const event of resolvedEvents) notify({ ...event, resolved: true });
      return res.json({ rule: rows[0] });
    } catch {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error("alert_rule_update_failed");
    } finally { client.release(); }
  }));

  router.delete("/:projectId/alerts/:ruleId", asyncHandler(async (req, res) => {
    const { projectId, ruleId } = req.params;
    if (!validId(projectId) || !validId(ruleId)) return res.status(400).json({ error: "invalid_id" });
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const owned = await client.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
      if (owned.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "project_not_found" });
      }
      const rule = await client.query(
        "SELECT id FROM alert_rules WHERE id = $1 AND project_id = $2 FOR UPDATE",
        [ruleId, projectId],
      );
      if (rule.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "alert_rule_not_found" });
      }
      const resolved = await client.query(
        "UPDATE alert_events SET resolved_at = now(), resolved_reason = 'rule_deleted' WHERE rule_id = $1 AND resolved_at IS NULL RETURNING project_id, metric, threshold, window_minutes, endpoint_method, endpoint_route, observed_value, request_count",
        [ruleId],
      );
      await client.query("DELETE FROM alert_rules WHERE id = $1 AND project_id = $2", [ruleId, projectId]);
      await client.query("COMMIT");
      for (const event of resolved.rows) notify({ ...event, resolved: true });
      return res.sendStatus(204);
    } catch {
      await client.query("ROLLBACK").catch(() => {});
      throw new Error("alert_rule_delete_failed");
    } finally { client.release(); }
  }));

  return router;
}

function createSlackNotifier(db, webhookCipher, fetchImpl = globalThis.fetch) {
  if (!webhookCipher || typeof fetchImpl !== "function") return () => {};
  return (event) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    timeout.unref?.();
    // Notifications are detached so Slack latency cannot delay evaluation.
    Promise.resolve().then(async () => {
      const { rows } = await db.query("SELECT name, slack_webhook_encrypted FROM projects WHERE id = $1", [event.project_id]);
      const project = rows[0];
      if (!project?.slack_webhook_encrypted) return;
      const webhookUrl = webhookCipher.decrypt(event.project_id, project.slack_webhook_encrypted);
      const status = event.resolved ? "RESOLVED" : "FIRING";
      const metric = event.metric === "error_rate" ? "Error rate" : "P95 latency";
      const unit = event.metric === "error_rate" ? "%" : " ms";
      const endpoint = event.endpoint_method ? `${event.endpoint_method} ${event.endpoint_route}` : "Whole project";
      const text = `Alert ${status}: ${escapeSlackText(project.name)} · ${escapeSlackText(endpoint)} · ${metric} ${event.observed_value}${unit} (threshold ${event.threshold}${unit}, ${event.request_count} requests over ${event.window_minutes} minutes)`;
      await fetchImpl(webhookUrl, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }), signal: controller.signal });
    }).catch(() => {}).finally(() => clearTimeout(timeout));
  };
}

async function evaluateRule(db, listedRule, notify) {
  const client = await db.connect();
  const notifications = [];
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      "SELECT id, project_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route FROM alert_rules WHERE id = $1 AND project_id = $2 AND enabled = TRUE FOR UPDATE",
      [listedRule.id, listedRule.project_id],
    );
    const rule = locked.rows[0];
    if (!rule) { await client.query("COMMIT"); return; }

    const { rows } = await client.query(`
      SELECT COUNT(*)::int AS request_count,
             COALESCE(100.0 * COUNT(*) FILTER (WHERE status_code >= 400) / NULLIF(COUNT(*), 0), 0)::float AS error_rate,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms)::float AS p95_latency
      FROM request_logs
      WHERE project_id = $1 AND created_at >= now() - ($2 * interval '1 minute')
        AND ($3::text IS NULL OR (method = $3 AND route = $4))
    `, [rule.project_id, rule.window_minutes, rule.endpoint_method, rule.endpoint_route]);
    const current = rows[0];
    const requestCount = Number(current.request_count);
    const active = await client.query(
      "SELECT id FROM alert_events WHERE rule_id = $1 AND resolved_at IS NULL FOR UPDATE",
      [rule.id],
    );
    if (requestCount < rule.minimum_request_count) {
      await client.query("COMMIT");
      return;
    }

    const observed = rule.metric === "error_rate" ? Number(current.error_rate) : Number(current.p95_latency ?? 0);
    if (observed > Number(rule.threshold)) {
      if (active.rows.length === 0) {
        const inserted = await client.query(
          `INSERT INTO alert_events
             (project_id, rule_id, metric, threshold, window_minutes, minimum_request_count, endpoint_method, endpoint_route, observed_value, request_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (rule_id) WHERE rule_id IS NOT NULL AND resolved_at IS NULL DO NOTHING
           RETURNING project_id, metric, threshold, window_minutes, endpoint_method, endpoint_route, observed_value, request_count`,
          [rule.project_id, rule.id, rule.metric, rule.threshold, rule.window_minutes, rule.minimum_request_count, rule.endpoint_method, rule.endpoint_route, observed, requestCount],
        );
        if (inserted.rows[0]) notifications.push(inserted.rows[0]);
      } else {
        await client.query(
          "UPDATE alert_events SET observed_value = $1, request_count = $2 WHERE id = $3 AND resolved_at IS NULL",
          [observed, requestCount, active.rows[0].id],
        );
      }
    } else if (active.rows.length > 0) {
      const resolved = await client.query(
        "UPDATE alert_events SET resolved_at = now(), resolved_reason = 'recovered', observed_value = $1, request_count = $2 WHERE id = $3 AND resolved_at IS NULL RETURNING project_id, metric, threshold, window_minutes, endpoint_method, endpoint_route, observed_value, request_count",
        [observed, requestCount, active.rows[0].id],
      );
      if (resolved.rows[0]) notifications.push({ ...resolved.rows[0], resolved: true });
    }
    await client.query("COMMIT");
    for (const event of notifications) notify(event);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}

export function createAlertEvaluator(db, { onRuleError = (ruleId, error) => {
  logger.error("alert_rule_evaluation_failed", { ruleId: Number(ruleId), errorCode: error?.code });
}, onJobError = (error) => {
  logger.error("alert_evaluator_job_failed", { errorCode: error?.code });
}, webhookCipher, fetchImpl = globalThis.fetch } = {}) {
  const notify = createSlackNotifier(db, webhookCipher, fetchImpl);
  let running = false;
  let timer;

  async function runOnce() {
    if (running) return false;
    running = true;
    try {
      const { rows } = await db.query("SELECT id, project_id FROM alert_rules WHERE enabled = TRUE ORDER BY id");
      for (const rule of rows) {
        try { await evaluateRule(db, rule, notify); }
        catch (error) { onRuleError(rule.id, error); }
      }
      return true;
    } catch (error) {
      onJobError(error);
      return false;
    } finally { running = false; }
  }

  return {
    runOnce,
    start(intervalMs = 60_000) {
      if (timer) return;
      void runOnce();
      timer = setInterval(() => { void runOnce(); }, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
}
