import express from "express";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { escapeSlackText } from "./webhook-crypto.js";
import { logger } from "./logger.js";

const MAX_MONITORS_PER_PROJECT = 5;
const INTERVALS = new Set([60, 300, 900]);
const FAILURES_BEFORE_DOWN = 2;
const TIMEOUT_MS = 10_000;

// Monitor URLs are user input: never let the server reach private or internal addresses.
const blocked = new net.BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) {
  blocked.addSubnet(address, prefix, "ipv4");
}
blocked.addSubnet("2001:db8::", 32, "ipv6");
blocked.addSubnet("2001::", 23, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");
const globalV6 = new net.BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
  return false;
}

export function parseMonitorUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password) return null;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (host === "localhost" || (net.isIP(host) && !isPublicAddress(host))) return null;
    url.hash = "";
    return url.href;
  } catch { return null; }
}

// Validating inside lookup checks the exact address being connected to (no DNS rebinding gap).
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(Object.assign(new Error("blocked"), { code: "BLOCKED_ADDRESS" }));
    }
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

export function checkUrl(value) {
  const started = process.hrtime.bigint();
  const elapsed = () => Number(process.hrtime.bigint() - started) / 1e6;
  return new Promise((resolve) => {
    const done = (ok, statusCode, error) => resolve({ ok, statusCode, error, ms: elapsed() });
    if (!parseMonitorUrl(value)) return done(false, null, "BLOCKED_URL");
    const url = new URL(value);
    const request = (url.protocol === "https:" ? https : http).request(url, {
      method: "GET", lookup: safeLookup, agent: false, signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": "ApiTrace-Uptime/1.0" },
    }, (response) => {
      // Redirects are not followed; a 3xx counts as reachable.
      done(response.statusCode < 400, response.statusCode, null);
      response.destroy();
    });
    request.on("error", (error) => done(false, null, error.name === "AbortError" ? "TIMEOUT" : error.code ?? "REQUEST_FAILED"));
    request.end();
  });
}

export function createUptimeRouter(db) {
  const router = express.Router();
  const validId = (v) => /^[1-9]\d{0,17}$/.test(v);
  const handle = (fn) => async (req, res) => {
    try {
      const { projectId, monitorId } = req.params;
      if (!validId(projectId) || (monitorId !== undefined && !validId(monitorId))) {
        return res.status(400).json({ error: "invalid_id" });
      }
      const owned = await db.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2", [projectId, req.auth.id]);
      if (!owned.rows[0]) return res.status(404).json({ error: "project_not_found" });
      return await fn(req, res);
    } catch (error) {
      logger.error("uptime_request_failed", { errorCode: error?.code });
      return res.status(500).json({ error: "internal_error" });
    }
  };

  router.get("/:projectId/monitors", handle(async (req, res) => {
    const { rows } = await db.query(`
      SELECT m.id, m.url, m.interval_seconds, m.status, s.*
      FROM uptime_monitors m
      LEFT JOIN LATERAL (
        SELECT MAX(checked_at) AS last_checked_at,
          (100.0 * COUNT(*) FILTER (WHERE ok AND checked_at >= now() - interval '24 hours')
            / NULLIF(COUNT(*) FILTER (WHERE checked_at >= now() - interval '24 hours'), 0))::float AS uptime_24h,
          (100.0 * COUNT(*) FILTER (WHERE ok AND checked_at >= now() - interval '7 days')
            / NULLIF(COUNT(*) FILTER (WHERE checked_at >= now() - interval '7 days'), 0))::float AS uptime_7d,
          (100.0 * COUNT(*) FILTER (WHERE ok) / NULLIF(COUNT(*), 0))::float AS uptime_30d
        FROM uptime_checks WHERE monitor_id = m.id AND checked_at >= now() - interval '30 days'
      ) s ON TRUE
      WHERE m.project_id = $1 ORDER BY m.id`, [req.params.projectId]);
    res.json({ monitors: rows });
  }));

  router.post("/:projectId/monitors", handle(async (req, res) => {
    const url = parseMonitorUrl(req.body?.url);
    const interval = req.body?.interval_seconds ?? 300;
    if (!url || !INTERVALS.has(interval)) return res.status(400).json({ error: "invalid_monitor" });
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM projects WHERE id = $1 FOR UPDATE", [req.params.projectId]);
      const count = await client.query("SELECT COUNT(*)::int AS count FROM uptime_monitors WHERE project_id = $1", [req.params.projectId]);
      if (count.rows[0].count >= MAX_MONITORS_PER_PROJECT) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "monitor_limit_reached" });
      }
      const { rows } = await client.query(
        "INSERT INTO uptime_monitors (project_id, url, interval_seconds) VALUES ($1, $2, $3) RETURNING id, url, interval_seconds, status",
        [req.params.projectId, url, interval]);
      await client.query("COMMIT");
      return res.status(201).json({ monitor: rows[0] });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }));

  router.delete("/:projectId/monitors/:monitorId", handle(async (req, res) => {
    const { rows } = await db.query("DELETE FROM uptime_monitors WHERE id = $1 AND project_id = $2 RETURNING id",
      [req.params.monitorId, req.params.projectId]);
    return rows[0] ? res.sendStatus(204) : res.status(404).json({ error: "monitor_not_found" });
  }));

  return router;
}

export function createUptimeWorker(db, { webhookCipher, check = checkUrl, fetchImpl = globalThis.fetch } = {}) {
  let running = false;
  let timer;

  async function notify(monitor, status) {
    if (!webhookCipher) return;
    const { rows } = await db.query("SELECT name, slack_webhook_encrypted FROM projects WHERE id = $1", [monitor.project_id]);
    if (!rows[0]?.slack_webhook_encrypted) return;
    const target = new URL(monitor.url);
    await fetchImpl(webhookCipher.decrypt(monitor.project_id, rows[0].slack_webhook_encrypted), {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(3000),
      headers: { "Content-Type": "application/json" },
      // Query strings may hold tokens, so only origin and path are sent.
      body: JSON.stringify({ text: `Uptime ${status === "down" ? "DOWN" : "RECOVERED"}: ${escapeSlackText(rows[0].name)} · ${escapeSlackText(target.origin + target.pathname)}` }),
    });
  }

  async function runMonitor(monitor) {
    const result = await check(monitor.url);
    await db.query("INSERT INTO uptime_checks (monitor_id, ok, status_code, response_time_ms, error) VALUES ($1, $2, $3, $4, $5)",
      [monitor.id, result.ok, result.statusCode, result.ms, result.error]);
    const failures = result.ok ? 0 : monitor.consecutive_failures + 1;
    const status = result.ok ? "up" : failures >= FAILURES_BEFORE_DOWN ? "down" : monitor.status;
    await db.query("UPDATE uptime_monitors SET status = $2, consecutive_failures = $3 WHERE id = $1", [monitor.id, status, failures]);
    const wentDown = status === "down" && monitor.status !== "down";
    const recovered = status === "up" && monitor.status === "down";
    if (wentDown || recovered) await notify(monitor, status).catch(() => logger.error("uptime_notify_failed", {}));
  }

  async function runOnce() {
    if (running) return;
    running = true;
    try {
      // SKIP LOCKED lets several server instances share the work without duplicate checks.
      const { rows } = await db.query(`
        UPDATE uptime_monitors SET next_check_at = now() + interval_seconds * interval '1 second'
        WHERE id IN (SELECT id FROM uptime_monitors WHERE next_check_at <= now()
                     ORDER BY next_check_at LIMIT 20 FOR UPDATE SKIP LOCKED)
        RETURNING id, project_id, url, status, consecutive_failures`);
      const results = await Promise.allSettled(rows.map(runMonitor));
      if (results.some((r) => r.status === "rejected")) logger.error("uptime_check_failed", {});
      await db.query(`DELETE FROM uptime_checks WHERE id IN
        (SELECT id FROM uptime_checks WHERE checked_at < now() - interval '30 days' LIMIT 1000)`);
    } catch (error) {
      logger.error("uptime_worker_failed", { errorCode: error?.code });
    } finally { running = false; }
  }

  return {
    runOnce,
    start(intervalMs = 15_000) {
      if (timer) return;
      void runOnce();
      timer = setInterval(() => void runOnce(), intervalMs);
      timer.unref?.();
    },
    stop() { clearInterval(timer); timer = undefined; },
  };
}
