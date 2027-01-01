import express from "express";
import pg from "pg";
import { pathToFileURL } from "node:url";
import { createAuthMiddleware, createAuthRouter, createCsrfMiddleware } from "./lib/auth.js";
import { createAlertEvaluator, createAlertRouter } from "./lib/alerts.js";
import { readApiKeyPrefix, verifyProjectApiKey } from "./lib/api-keys.js";
import { consumeRateLimit, hashRateLimitKey } from "./lib/rate-limit.js";
import { createProjectRouter, getProjectStats } from "./lib/projects.js";
import { createRequestLogRetentionJob } from "./lib/request-log-retention.js";
import { createWebhookCipher, parseWebhookEncryptionKey } from "./lib/webhook-crypto.js";
import { LIMITS } from "./lib/limits.js";
import { createAuthenticatedUserRateLimiter } from "./lib/authenticated-rate-limit.js";
import { logger } from "./lib/logger.js";
import { createUptimeRouter, createUptimeWorker } from "./lib/uptime.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
pool.on("error", (error) => logger.error("database_pool_error", { errorCode: error?.code }));

function validRequestLogs(logs) {
  return Array.isArray(logs) && logs.length <= LIMITS.maxIngestLogsPerRequest && logs.every((log) => {
    const hasValidTimestamp = log?.at === undefined ||
      (typeof log.at === "string" && Number.isFinite(Date.parse(log.at)));
    const hasValidIp = log?.ip === undefined ||
      (typeof log.ip === "string" && log.ip.length <= 64);
    return typeof log?.method === "string" && log.method.length > 0 && log.method.length <= 32 &&
      typeof log.route === "string" && log.route.length > 0 && log.route.length <= 2048 &&
      Number.isInteger(log.status) && log.status >= 100 && log.status <= 599 &&
      typeof log.ms === "number" && Number.isFinite(log.ms) && log.ms >= 0 && hasValidTimestamp && hasValidIp;
  });
}

function bearerValue(req) {
  const match = /^Bearer ([^\s]+)$/.exec(req.get("authorization") ?? "");
  return match?.[1] ?? null;
}

export function createIngestAuthentication(db, rateLimitSecret = process.env.AUTH_TOKEN_SECRET) {
  return async (req, res, next) => {
    const key = bearerValue(req);
    const prefix = readApiKeyPrefix(key);
    if (!prefix) return res.status(401).json({ error: "unauthorized" });

    try {
      const { rows } = await db.query(
        "SELECT id, project_id, key_prefix, key_hash FROM api_keys WHERE key_prefix = $1 AND revoked_at IS NULL",
        [prefix],
      );
      const candidate = rows[0];
      if (!verifyProjectApiKey(candidate, key)) return res.status(401).json({ error: "unauthorized" });

      const touch = await db.query(
        "UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING project_id",
        [candidate.id],
      );
      if (touch.rows.length === 0) return res.status(401).json({ error: "unauthorized" });
      const rate = await consumeRateLimit(db, {
        scope: "ingest_key",
        keyHash: hashRateLimitKey(rateLimitSecret, "ingest_key", String(candidate.id)),
        limit: LIMITS.ingestRequestsPerApiKey,
        windowSeconds: LIMITS.ingestRequestWindowSeconds,
      });
      if (!rate.allowed) {
        res.set("Retry-After", String(rate.retryAfterSeconds));
        return res.status(429).json({ error: "rate_limited" });
      }
      req.ingestProjectId = touch.rows[0].project_id;
      return next();
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  };
}

export function createDeployAuthentication(db, rateLimitSecret = process.env.AUTH_TOKEN_SECRET) {
  return async (req, res, next) => {
    const key = bearerValue(req);
    const prefix = readApiKeyPrefix(key);
    if (!prefix) return res.status(401).json({ error: "unauthorized" });

    try {
      const { rows } = await db.query(
        "SELECT id, project_id, key_prefix, key_hash FROM api_keys WHERE key_prefix = $1 AND revoked_at IS NULL",
        [prefix],
      );
      const candidate = rows[0];
      if (!verifyProjectApiKey(candidate, key)) return res.status(401).json({ error: "unauthorized" });

      const touch = await db.query(
        "UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING project_id",
        [candidate.id],
      );
      if (touch.rows.length === 0) return res.status(401).json({ error: "unauthorized" });
      const rate = await consumeRateLimit(db, {
        scope: "deploy_marker_key",
        keyHash: hashRateLimitKey(rateLimitSecret, "deploy_marker_key", String(candidate.id)),
        limit: LIMITS.deployMarkerRequestsPerApiKey,
        windowSeconds: LIMITS.deployMarkerRequestWindowSeconds,
      });
      if (!rate.allowed) {
        res.set("Retry-After", String(rate.retryAfterSeconds));
        return res.status(429).json({ error: "rate_limited" });
      }
      req.deployProjectId = touch.rows[0].project_id;
      return next();
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  };
}

function validDeployMarker(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (typeof body.version !== "string") return null;
  const version = body.version.trim();
  const versionLength = Array.from(version).length;
  if (versionLength < 1 || versionLength > LIMITS.maxDeployVersionLength) return null;

  let note = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== "string") return null;
    note = body.note.trim();
    if (Array.from(note).length > LIMITS.maxDeployNoteLength) return null;
  }

  let deployedAt;
  if (body.deployed_at !== undefined) {
    if (typeof body.deployed_at !== "string" ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(body.deployed_at)) return null;
    const localTimestamp = `${body.deployed_at.slice(0, 19)}Z`;
    if (new Date(localTimestamp).toISOString().slice(0, 19) !== body.deployed_at.slice(0, 19)) return null;
    const timestamp = Date.parse(body.deployed_at);
    if (!Number.isFinite(timestamp) || timestamp > Date.now()) return null;
    deployedAt = new Date(timestamp);
  }

  return { version, note: note || null, deployedAt };
}

function utcDayBounds(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

export function createDeployMarkerHandler(db) {
  return async (req, res) => {
    const marker = validDeployMarker(req.body);
    if (!marker) return res.status(400).json({ error: "invalid_deploy_marker" });

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const locked = await client.query("SELECT id FROM projects WHERE id = $1 FOR UPDATE", [req.deployProjectId]);
      if (!locked.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "project_not_found" });
      }
      const { start, end } = utcDayBounds();
      const count = await client.query(
        "SELECT COUNT(*)::int AS count FROM deploy_markers WHERE project_id = $1 AND created_at >= $2 AND created_at < $3",
        [req.deployProjectId, start, end],
      );
      if (Number(count.rows[0]?.count ?? 0) >= LIMITS.deployMarkersPerProjectPerUtcDay) {
        await client.query("ROLLBACK");
        const retryAfterSeconds = Math.max(1, Math.ceil((end.getTime() - Date.now()) / 1000));
        res.set("Retry-After", String(retryAfterSeconds));
        return res.status(429).json({ error: "deploy_marker_daily_limit_reached" });
      }
      const { rows } = await client.query(
        `INSERT INTO deploy_markers (project_id, version, note, deployed_at)
         VALUES ($1, $2, $3, COALESCE($4, now()))
         RETURNING id, project_id, version, note, deployed_at, created_at`,
        [req.deployProjectId, marker.version, marker.note, marker.deployedAt ?? null],
      );
      await client.query("COMMIT");
      return res.status(201).json({ deploy: rows[0] });
    } catch {
      await client.query("ROLLBACK").catch(() => {});
      return res.status(500).json({ error: "internal_error" });
    } finally {
      client.release();
    }
  };
}

export function createMonitorApp({ db = pool, tokenSecret = process.env.AUTH_TOKEN_SECRET,
  authenticatedUserLimiter = createAuthenticatedUserRateLimiter(),
  webhookCipher = createWebhookCipher(parseWebhookEncryptionKey(process.env.WEBHOOK_ENCRYPTION_KEY)),
  slackFetchImpl = globalThis.fetch } = {}) {
  if (!process.env.DATABASE_URL && db === pool) throw new Error("DATABASE_URL is required.");
  if (typeof tokenSecret !== "string" || Buffer.byteLength(tokenSecret, "utf8") < 32) {
    throw new Error("AUTH_TOKEN_SECRET must contain at least 32 bytes.");
  }

  const app = express();
  const configuredOrigins = process.env.FRONTEND_ORIGINS;
  if (process.env.NODE_ENV === "production" && !configuredOrigins) {
    throw new Error("FRONTEND_ORIGINS must list the deployed Vercel origin in production.");
  }
  const allowedOrigins = new Set((configuredOrigins ?? "http://localhost:5173,http://127.0.0.1:5173")
    .split(",").map((origin) => origin.trim()).filter(Boolean));
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  app.get("/", (_req, res) => res.json({ status: "ok", message: "APITrace API is running" }));
  app.get("/health", (_req, res) => res.set("Cache-Control", "no-store").json({ status: "ok" }));
  let readyCacheUntil = 0;
  let readyCacheStatus = 503;
  let readyQuery;
  app.get("/health/ready", async (_req, res) => {
    if (Date.now() >= readyCacheUntil) {
      if (!readyQuery) {
        readyQuery = Promise.resolve().then(() => db.query("SELECT 1")).then(() => {
          readyCacheStatus = 200;
        }).catch(() => {
          readyCacheStatus = 503;
        }).finally(() => {
          readyCacheUntil = Date.now() + LIMITS.readyCheckCacheMs;
          readyQuery = undefined;
        });
      }
      await readyQuery;
    }
    res.set("Cache-Control", "no-store");
    return res.status(readyCacheStatus).json({ status: readyCacheStatus === 200 ? "ready" : "unavailable" });
  });

  const requireAuth = createAuthMiddleware(tokenSecret);
  app.use("/v1/auth", createAuthRouter({ db, tokenSecret, allowedOrigins, authenticatedUserLimiter }));
  app.use("/v1/projects", requireAuth, authenticatedUserLimiter,
    createCsrfMiddleware(tokenSecret, allowedOrigins), createProjectRouter(db),
    createUptimeRouter(db),
    createAlertRouter(db, { webhookCipher, tokenSecret, fetchImpl: slackFetchImpl }));

  app.post("/v1/deploys", createDeployAuthentication(db, tokenSecret), createDeployMarkerHandler(db));

  app.post("/v1/ingest", createIngestAuthentication(db, tokenSecret), async (req, res) => {
    const logs = req.body;
    if (!validRequestLogs(logs)) return res.status(400).json({ error: "bad_data" });

    if (logs.length === 0) return res.sendStatus(202);

    try {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const quota = await client.query(
          `INSERT INTO project_daily_ingest_usage (project_id, usage_date, logs_used)
           VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2)
           ON CONFLICT (project_id, usage_date) DO UPDATE SET
             logs_used = project_daily_ingest_usage.logs_used + EXCLUDED.logs_used,
             updated_at = now()
           WHERE project_daily_ingest_usage.logs_used + EXCLUDED.logs_used <= $3
           RETURNING logs_used`,
          [req.ingestProjectId, logs.length, LIMITS.logsPerProjectPerUtcDay],
        );
        if (quota.rows.length === 0) {
          await client.query("ROLLBACK");
          const now = new Date();
          const midnightUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
          const retryAfterSeconds = Math.max(1, Math.ceil((midnightUtc - now.getTime()) / 1000));
          res.set("Retry-After", String(retryAfterSeconds));
          return res.status(429).json({ error: "daily_project_quota_exceeded" });
        }
        await client.query(
        `INSERT INTO request_logs (project_id, method, route, status_code, response_time_ms, created_at, ip)
         SELECT $1, m, r, s, t, COALESCE(a, now()), i
         FROM unnest($2::text[], $3::text[], $4::int[], $5::double precision[], $6::timestamptz[], $7::text[])
           AS x(m, r, s, t, a, i)`,
        [req.ingestProjectId, logs.map((log) => log.method), logs.map((log) => log.route),
          logs.map((log) => log.status), logs.map((log) => log.ms), logs.map((log) => log.at ?? null),
          logs.map((log) => log.ip ?? null)],
      );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally { client.release(); }
      return res.sendStatus(202);
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  });

  app.get("/stats", requireAuth, authenticatedUserLimiter, async (req, res) => {
    const result = await getProjectStats(db, req.auth.id, req.query.project_id);
    return res.status(result.status).json(result.body);
  });

  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === "entity.too.large") return res.status(413).json({ error: "payload_too_large" });
    if (error?.type === "entity.parse.failed") return res.status(400).json({ error: "invalid_json" });
    return res.status(500).json({ error: "internal_error" });
  });

  return app;
}

export function startMonitor(port = Number(process.env.PORT) || 4000, host = process.env.HOST || "0.0.0.0") {
  const app = createMonitorApp();
  const webhookCipher = createWebhookCipher(parseWebhookEncryptionKey(process.env.WEBHOOK_ENCRYPTION_KEY));
  const alertEvaluator = createAlertEvaluator(pool, { webhookCipher });
  const retentionJob = createRequestLogRetentionJob(pool);
  alertEvaluator.start(60_000);
  const uptimeWorker = createUptimeWorker(pool, { webhookCipher });
  uptimeWorker.start();
  void retentionJob.start();
  const server = app.listen(port, host, () => {
    const address = server.address();
    const actualPort = address && typeof address === "object" ? address.port : port;
    logger.info("server_started", { port: actualPort });
  });
  server.once("close", () => {
    alertEvaluator.stop();
    retentionJob.stop();
    uptimeWorker.stop();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startMonitor();
}
