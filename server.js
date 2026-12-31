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

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
pool.on("error", (error) => console.error("Database pool error:", error.code ?? "unknown"));

function validRequestLogs(logs) {
  return Array.isArray(logs) && logs.length <= 500 && logs.every((log) => {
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
        limit: 600,
        windowSeconds: 60,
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

export function createMonitorApp({ db = pool, tokenSecret = process.env.AUTH_TOKEN_SECRET,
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

  const requireAuth = createAuthMiddleware(tokenSecret);
  app.use("/v1/auth", createAuthRouter({ db, tokenSecret, allowedOrigins }));
  app.use("/v1/projects", requireAuth, createCsrfMiddleware(tokenSecret, allowedOrigins), createProjectRouter(db));
  app.use("/v1/projects", requireAuth, createCsrfMiddleware(tokenSecret, allowedOrigins), createAlertRouter(db, { webhookCipher, tokenSecret, fetchImpl: slackFetchImpl }));

  app.post("/v1/ingest", createIngestAuthentication(db, tokenSecret), async (req, res) => {
    const logs = req.body;
    if (!validRequestLogs(logs)) return res.status(400).json({ error: "bad_data" });

    try {
      await db.query(
        `INSERT INTO request_logs (project_id, method, route, status_code, response_time_ms, created_at, ip)
         SELECT $1, m, r, s, t, COALESCE(a, now()), i
         FROM unnest($2::text[], $3::text[], $4::int[], $5::double precision[], $6::timestamptz[], $7::text[])
           AS x(m, r, s, t, a, i)`,
        [req.ingestProjectId, logs.map((log) => log.method), logs.map((log) => log.route),
          logs.map((log) => log.status), logs.map((log) => log.ms), logs.map((log) => log.at ?? null),
          logs.map((log) => log.ip ?? null)],
      );
      return res.sendStatus(202);
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  });

  app.get("/stats", requireAuth, async (req, res) => {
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
  void retentionJob.start();
  const server = app.listen(port, host, () => {
    const address = server.address();
    const actualPort = address && typeof address === "object" ? address.port : port;
    console.log(`Monitor: http://${host}:${actualPort}`);
  });
  server.once("close", () => {
    alertEvaluator.stop();
    retentionJob.stop();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startMonitor();
}
