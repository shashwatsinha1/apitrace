import express from "express";
import { createProjectApiKey } from "./api-keys.js";
import { LIMITS } from "./limits.js";

const MAX_PG_ID = 9223372036854775807n;

function isProjectId(value) {
  if (typeof value !== "string" || !/^[1-9]\d{0,18}$/.test(value)) return false;
  try {
    return BigInt(value) <= MAX_PG_ID;
  } catch {
    return false;
  }
}

function projectName(value) {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 100 ? name : null;
}

function keyName(value) {
  if (value === undefined) return "Default";
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 80 ? name : null;
}

function asyncHandler(handler) {
  return (req, res) => Promise.resolve(handler(req, res)).catch(() => {
    if (!res.headersSent) res.status(500).json({ error: "internal_error" });
  });
}

export async function getProjectStats(db, userId, projectId) {
  if (!isProjectId(projectId)) return { status: 400, body: { error: "invalid_project_id" } };
  const ownership = await db.query(
    "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (ownership.rows.length === 0) return { status: 404, body: { error: "project_not_found" } };

  const { rows } = await db.query(`
    SELECT method, route, COUNT(*)::int AS total,
           (COUNT(*) FILTER (WHERE status_code >= 400))::int AS errors,
           ROUND(AVG(response_time_ms)::numeric, 1)::float AS avg_ms
    FROM request_logs
    WHERE project_id = $1
    GROUP BY method, route
    ORDER BY avg_ms DESC
  `, [projectId]);
  return { status: 200, body: rows };
}

export async function getProjectOverview(db, userId, projectId, range = "24 hours") {
  if (!isProjectId(projectId)) return { status: 400, body: { error: "invalid_project_id" } };
  const ranges = new Map([
    ["Last hour", { interval: "1 hour", bucket: "5 minutes" }],
    ["24 hours", { interval: "24 hours", bucket: "1 hour" }],
    ["7 days", { interval: "7 days", bucket: "6 hours" }],
    ["30 days", { interval: "30 days", bucket: "1 day" }],
  ]);
  const selectedRange = ranges.get(range);
  if (!selectedRange) return { status: 400, body: { error: "invalid_time_range" } };

  const ownership = await db.query(
    "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (ownership.rows.length === 0) return { status: 404, body: { error: "project_not_found" } };

  const summary = await db.query(`
    SELECT COUNT(*)::int AS total_requests,
           (COUNT(*) FILTER (WHERE status_code >= 400))::int AS error_count,
           COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status_code >= 400) / NULLIF(COUNT(*), 0), 2), 0)::float AS error_rate,
           ROUND(AVG(response_time_ms)::numeric, 1)::float AS average_latency_ms
    FROM request_logs
    WHERE project_id = $1 AND created_at >= now() - $2::interval AND created_at < now()
  `, [projectId, selectedRange.interval]);
  const hourly = await db.query(`
    WITH bounds AS (
      SELECT now() AS range_end, now() - $2::interval AS range_start
    ), buckets AS (
      SELECT generate_series(range_start, range_end - $3::interval, $3::interval) AS hour
      FROM bounds
    )
    SELECT hours.hour, COUNT(log.id)::int AS total,
           COUNT(log.id) FILTER (WHERE log.status_code >= 400)::int AS errors
    FROM buckets AS hours
    LEFT JOIN request_logs AS log
      ON log.project_id = $1 AND log.created_at >= hours.hour AND log.created_at < hours.hour + $3::interval
    GROUP BY hours.hour
    ORDER BY hours.hour
  `, [projectId, selectedRange.interval, selectedRange.bucket]);
  const slowest = await db.query(`
    SELECT method, route, COUNT(*)::int AS total,
           (COUNT(*) FILTER (WHERE status_code >= 400))::int AS errors,
           ROUND(AVG(response_time_ms)::numeric, 1)::float AS avg_ms
    FROM request_logs
    WHERE project_id = $1 AND created_at >= now() - $2::interval AND created_at < now()
    GROUP BY method, route
    ORDER BY AVG(response_time_ms) DESC
    LIMIT 10
  `, [projectId, selectedRange.interval]);

  return {
    status: 200,
    body: {
      range,
      summary: summary.rows[0],
      hourly_requests: hourly.rows,
      slowest_endpoints: slowest.rows,
    },
  };
}

export async function getProjectRequests(db, userId, projectId, filters = {}) {
  if (!isProjectId(projectId)) return { status: 400, body: { error: "invalid_project_id" } };
  const pageValue = filters.page === undefined ? "1" : filters.page;
  if (typeof pageValue !== "string" || !/^[1-9]\d*$/.test(pageValue) || Number(pageValue) > Number.MAX_SAFE_INTEGER) {
    return { status: 400, body: { error: "invalid_page" } };
  }
  const page = Number(pageValue);
  if ((filters.method !== undefined && typeof filters.method !== "string") ||
      (filters.route !== undefined && typeof filters.route !== "string")) {
    return { status: 400, body: { error: "invalid_request_filters" } };
  }
  const method = filters.method === undefined ? "" : filters.method.trim().toUpperCase();
  const route = filters.route === undefined ? "" : filters.route.trim();
  let statusCode = null;
  if (method.length > 32 || route.length > 2048) return { status: 400, body: { error: "invalid_request_filters" } };
  if (filters.status !== undefined && filters.status !== "") {
    if (typeof filters.status !== "string" || !/^\d{3}$/.test(filters.status)) {
      return { status: 400, body: { error: "invalid_status_filter" } };
    }
    statusCode = Number(filters.status);
    if (statusCode < 100 || statusCode > 599) return { status: 400, body: { error: "invalid_status_filter" } };
  }

  const ownership = await db.query(
    "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (ownership.rows.length === 0) return { status: 404, body: { error: "project_not_found" } };

  const conditions = ["project_id = $1"];
  const values = [projectId];
  if (method) { values.push(method); conditions.push(`method = $${values.length}`); }
  if (statusCode !== null) { values.push(statusCode); conditions.push(`status_code = $${values.length}`); }
  if (route) { values.push(`%${route}%`); conditions.push(`route ILIKE $${values.length}`); }
  const where = conditions.join(" AND ");
  const count = await db.query(`SELECT COUNT(*)::int AS total FROM request_logs WHERE ${where}`, values);
  const total = count.rows[0]?.total ?? 0;
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const rows = await db.query(
    `SELECT id, method, route, status_code, response_time_ms, created_at
     FROM request_logs WHERE ${where}
     ORDER BY created_at DESC, id DESC
     LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, pageSize, offset],
  );
  return {
    status: 200,
    body: { requests: rows.rows, page, page_size: pageSize, total, total_pages: Math.ceil(total / pageSize) },
  };
}

export async function getProjectEndpoints(db, userId, projectId, range = "24 hours") {
  if (!isProjectId(projectId)) return { status: 400, body: { error: "invalid_project_id" } };
  const ranges = new Map([
    ["Last hour", "1 hour"],
    ["24 hours", "24 hours"],
    ["7 days", "7 days"],
    ["30 days", "30 days"],
  ]);
  const interval = ranges.get(range);
  if (!interval) return { status: 400, body: { error: "invalid_time_range" } };

  const ownership = await db.query(
    "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (ownership.rows.length === 0) return { status: 404, body: { error: "project_not_found" } };

  const { rows } = await db.query(`
    SELECT method, route, COUNT(*)::int AS request_count,
           (COUNT(*) FILTER (WHERE status_code >= 400))::int AS error_count,
           COALESCE(ROUND(100.0 * COUNT(*) FILTER (WHERE status_code >= 400) / NULLIF(COUNT(*), 0), 2), 0)::float AS error_rate,
           ROUND(AVG(response_time_ms)::numeric, 1)::float AS avg_ms,
           ROUND((percentile_cont(0.50) WITHIN GROUP (ORDER BY response_time_ms))::numeric, 1)::float AS p50_ms,
           ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms))::numeric, 1)::float AS p95_ms,
           ROUND((percentile_cont(0.99) WITHIN GROUP (ORDER BY response_time_ms))::numeric, 1)::float AS p99_ms
    FROM request_logs
    WHERE project_id = $1 AND created_at >= now() - $2::interval
    GROUP BY method, route
    ORDER BY method, route
  `, [projectId, interval]);
  return { status: 200, body: { range, endpoints: rows } };
}

export async function getProjectDeploys(db, userId, projectId, range = "24 hours") {
  if (!isProjectId(projectId)) return { status: 400, body: { error: "invalid_project_id" } };
  const ranges = new Map([
    ["Last hour", "1 hour"],
    ["24 hours", "24 hours"],
    ["7 days", "7 days"],
    ["30 days", "30 days"],
  ]);
  const interval = ranges.get(range);
  if (!interval) return { status: 400, body: { error: "invalid_time_range" } };

  const ownership = await db.query(
    "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (ownership.rows.length === 0) return { status: 404, body: { error: "project_not_found" } };

  const { rows } = await db.query(
    `SELECT id, version, note, deployed_at
     FROM deploy_markers
     WHERE project_id = $1 AND deployed_at >= now() - $2::interval AND deployed_at <= now()
     ORDER BY deployed_at, id`,
    [projectId, interval],
  );
  return { status: 200, body: { range, deploys: rows } };
}

export async function getProjectWhySlow(db, userId, projectId, range = "24 hours") {
  if (!isProjectId(projectId)) return { status: 400, body: { error: "invalid_project_id" } };
  const ranges = new Map([
    ["Last hour", { interval: "1 hour", bucket: "5 minutes" }],
    ["24 hours", { interval: "24 hours", bucket: "1 hour" }],
    ["7 days", { interval: "7 days", bucket: "6 hours" }],
    ["30 days", { interval: "30 days", bucket: "1 day" }],
  ]);
  const selectedRange = ranges.get(range);
  if (!selectedRange) return { status: 400, body: { error: "invalid_time_range" } };

  const ownership = await db.query(
    "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
    [projectId, userId],
  );
  if (ownership.rows.length === 0) return { status: 404, body: { error: "project_not_found" } };

  const comparison = await db.query(`
    WITH bounds AS (
      SELECT now() AS range_end,
             now() - $2::interval AS range_start,
             now() - ($2::interval * 2) AS previous_start
    )
    SELECT log.method, log.route,
           COUNT(*) FILTER (WHERE log.created_at >= bounds.range_start)::int AS current_requests,
           COUNT(*) FILTER (WHERE log.created_at < bounds.range_start)::int AS previous_requests,
           COUNT(*) FILTER (WHERE log.created_at >= bounds.range_start AND log.status_code >= 400)::int AS current_errors,
           COUNT(*) FILTER (WHERE log.created_at < bounds.range_start AND log.status_code >= 400)::int AS previous_errors,
           ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY log.response_time_ms)
             FILTER (WHERE log.created_at >= bounds.range_start))::numeric, 1)::float AS current_p95_ms,
           ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY log.response_time_ms)
             FILTER (WHERE log.created_at < bounds.range_start))::numeric, 1)::float AS previous_p95_ms
    FROM request_logs AS log
    CROSS JOIN bounds
    WHERE log.project_id = $1
      AND log.created_at >= bounds.previous_start
      AND log.created_at < bounds.range_end
    GROUP BY log.method, log.route
  `, [projectId, selectedRange.interval]);

  const eligible = comparison.rows.filter((row) =>
    Number(row.current_requests) >= 10 && Number(row.previous_requests) >= 10 &&
    row.current_p95_ms !== null && row.previous_p95_ms !== null &&
    Number.isFinite(Number(row.current_p95_ms)) && Number.isFinite(Number(row.previous_p95_ms)));
  const slower = eligible.filter((row) => {
    const rise = Number(row.current_p95_ms) - Number(row.previous_p95_ms);
    return Number(row.previous_p95_ms) > 0 && rise >= 100 && rise / Number(row.previous_p95_ms) >= 0.3;
  });

  let buckets = { rows: [] };
  if (slower.length > 0) {
    buckets = await db.query(`
      WITH bounds AS (
        SELECT now() AS range_end, now() - $2::interval AS range_start
      ), bucketed AS (
        SELECT log.method, log.route, log.response_time_ms,
               bounds.range_start + floor(
                 EXTRACT(EPOCH FROM (log.created_at - bounds.range_start)) / EXTRACT(EPOCH FROM $3::interval)
               )::double precision * $3::interval AS bucket_start
        FROM request_logs AS log
        CROSS JOIN bounds
        WHERE log.project_id = $1
          AND log.created_at >= bounds.range_start
          AND log.created_at < bounds.range_end
      )
      SELECT method, route, bucket_start,
             ROUND((percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms))::numeric, 1)::float AS bucket_p95_ms
      FROM bucketed
      GROUP BY method, route, bucket_start
      ORDER BY bucket_start
    `, [projectId, selectedRange.interval, selectedRange.bucket]);
  }

  let deployMarkers = { rows: [] };
  if (slower.length > 0 && (range === "Last hour" || range === "24 hours")) {
    deployMarkers = await db.query(
      `SELECT version, deployed_at
       FROM deploy_markers
       WHERE project_id = $1
         AND deployed_at >= now() - ($2::interval + interval '30 minutes')
         AND deployed_at <= now()
       ORDER BY deployed_at DESC, id DESC`,
      [projectId, selectedRange.interval],
    );
  }

  const endpoints = slower.map((row) => {
    const previousP95 = Number(row.previous_p95_ms);
    const currentP95 = Number(row.current_p95_ms);
    const previousErrorRate = Number(row.previous_errors) / Number(row.previous_requests) * 100;
    const currentErrorRate = Number(row.current_errors) / Number(row.current_requests) * 100;
    const firstBucket = buckets.rows.find((bucket) =>
      bucket.method === row.method && bucket.route === row.route &&
      Number(bucket.bucket_p95_ms) - previousP95 >= 100 &&
      (Number(bucket.bucket_p95_ms) - previousP95) / previousP95 >= 0.3);
    const riseStartedAt = firstBucket?.bucket_start ?? null;
    const riseTime = riseStartedAt === null ? Number.NaN : new Date(riseStartedAt).getTime();
    const matchingDeploy = Number.isFinite(riseTime)
      ? deployMarkers.rows.find((marker) => {
        const deployedAt = new Date(marker.deployed_at).getTime();
        const elapsed = riseTime - deployedAt;
        return elapsed >= 0 && elapsed <= 30 * 60 * 1000;
      })
      : undefined;
    return {
      method: row.method,
      route: row.route,
      request_count_before: Number(row.previous_requests),
      request_count_now: Number(row.current_requests),
      p95_before_ms: previousP95,
      p95_now_ms: currentP95,
      p95_change_percent: Math.round(((currentP95 - previousP95) / previousP95) * 1000) / 10,
      error_rate_before: Math.round(previousErrorRate * 100) / 100,
      error_rate_now: Math.round(currentErrorRate * 100) / 100,
      errors_also_rose: currentErrorRate > previousErrorRate,
      rise_started_at: riseStartedAt,
      rise_after_deploy_version: matchingDeploy?.version ?? null,
    };
  });

  return {
    status: 200,
    body: { range, eligible_endpoint_count: eligible.length, slower_endpoints: endpoints },
  };
}

export function createProjectRouter(db) {
  const router = express.Router();

  router.post("/", asyncHandler(async (req, res) => {
    const name = projectName(req.body?.name);
    if (!name) return res.status(400).json({ error: "invalid_project_name" });
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const user = await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [req.auth.id]);
      if (user.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "user_not_found" }); }
      const count = await client.query("SELECT COUNT(*)::int AS count FROM projects WHERE user_id = $1", [req.auth.id]);
      if (Number(count.rows[0].count) >= LIMITS.projectsPerUser) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "project_limit_reached" });
      }
      const { rows } = await client.query(
        "INSERT INTO projects (user_id, name) VALUES ($1, $2) RETURNING id, user_id, name, created_at, updated_at",
        [req.auth.id, name],
      );
      await client.query("COMMIT");
      return res.status(201).json({ project: rows[0] });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }));

  router.get("/", asyncHandler(async (req, res) => {
    const { rows } = await db.query(
      "SELECT id, user_id, name, created_at, updated_at FROM projects WHERE user_id = $1 ORDER BY created_at DESC, id DESC",
      [req.auth.id],
    );
    return res.json({ projects: rows });
  }));

  router.post("/:projectId/keys", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!isProjectId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    const name = keyName(req.body?.name);
    if (!name) return res.status(400).json({ error: "invalid_key_name" });
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const owned = await client.query("SELECT id FROM projects WHERE id = $1 AND user_id = $2 FOR UPDATE", [projectId, req.auth.id]);
      if (!owned.rows[0]) { await client.query("ROLLBACK"); return res.status(404).json({ error: "project_not_found" }); }
      const active = await client.query("SELECT COUNT(*)::int AS count FROM api_keys WHERE project_id = $1 AND revoked_at IS NULL", [projectId]);
      if (Number(active.rows[0].count) >= LIMITS.activeApiKeysPerProject) {
        await client.query("ROLLBACK");
        return res.status(409).json({ error: "api_key_limit_reached" });
      }
      const generated = createProjectApiKey();
      const { rows } = await client.query(
        "INSERT INTO api_keys (project_id, name, key_prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, project_id, name, key_prefix, created_at",
        [projectId, name, generated.keyPrefix, generated.keyHash],
      );
      await client.query("COMMIT");
      res.set("Cache-Control", "no-store");
      return res.status(201).json({ ...rows[0], api_key: generated.key });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { client.release(); }
  }));

  router.get("/:projectId/keys", asyncHandler(async (req, res) => {
    const { projectId } = req.params;
    if (!isProjectId(projectId)) return res.status(400).json({ error: "invalid_project_id" });
    const owned = await db.query(
      "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
      [projectId, req.auth.id],
    );
    if (owned.rows.length === 0) return res.status(404).json({ error: "project_not_found" });
    const { rows } = await db.query(
      `SELECT id, project_id, name, key_prefix, last_used_at, revoked_at, created_at
       FROM api_keys WHERE project_id = $1 ORDER BY created_at DESC, id DESC`,
      [projectId],
    );
    return res.json({ api_keys: rows });
  }));

  router.post("/:projectId/keys/:keyId/rotate", asyncHandler(async (req, res) => {
    const { projectId, keyId } = req.params;
    if (!isProjectId(projectId) || !isProjectId(keyId)) return res.status(400).json({ error: "invalid_id" });
    const name = keyName(req.body?.name);
    if (!name) return res.status(400).json({ error: "invalid_key_name" });

    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const project = await client.query(
        "SELECT id FROM projects WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [projectId, req.auth.id],
      );
      if (project.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "project_not_found" });
      }
      const existing = await client.query(
        "SELECT id FROM api_keys WHERE id = $1 AND project_id = $2 AND revoked_at IS NULL FOR UPDATE",
        [keyId, projectId],
      );
      if (existing.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "api_key_not_found" });
      }

      await client.query("UPDATE api_keys SET revoked_at = now() WHERE id = $1", [keyId]);
      const generated = createProjectApiKey();
      const { rows } = await client.query(
        "INSERT INTO api_keys (project_id, name, key_prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, project_id, name, key_prefix, created_at",
        [projectId, name, generated.keyPrefix, generated.keyHash],
      );
      await client.query("COMMIT");
      res.set("Cache-Control", "no-store");
      return res.status(201).json({ ...rows[0], api_key: generated.key });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }));

  router.delete("/:projectId/keys/:keyId", asyncHandler(async (req, res) => {
    const { projectId, keyId } = req.params;
    if (!isProjectId(projectId) || !isProjectId(keyId)) return res.status(400).json({ error: "invalid_id" });
    const owned = await db.query(
      "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
      [projectId, req.auth.id],
    );
    if (owned.rows.length === 0) return res.status(404).json({ error: "project_not_found" });
    const result = await db.query(
      "UPDATE api_keys SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1 AND project_id = $2 RETURNING id",
      [keyId, projectId],
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "api_key_not_found" });
    return res.sendStatus(204);
  }));

  router.get("/:projectId/stats", asyncHandler(async (req, res) => {
    const result = await getProjectStats(db, req.auth.id, req.params.projectId);
    return res.status(result.status).json(result.body);
  }));

  router.get("/:projectId/overview", asyncHandler(async (req, res) => {
    const range = req.query.range === undefined ? "24 hours" : req.query.range;
    if (typeof range !== "string") return res.status(400).json({ error: "invalid_time_range" });
    const result = await getProjectOverview(db, req.auth.id, req.params.projectId, range);
    return res.status(result.status).json(result.body);
  }));

  router.get("/:projectId/requests", asyncHandler(async (req, res) => {
    const result = await getProjectRequests(db, req.auth.id, req.params.projectId, {
      page: req.query.page,
      method: req.query.method,
      status: req.query.status,
      route: req.query.route,
    });
    return res.status(result.status).json(result.body);
  }));

  router.get("/:projectId/endpoints", asyncHandler(async (req, res) => {
    const range = req.query.range === undefined ? "24 hours" : req.query.range;
    if (typeof range !== "string") return res.status(400).json({ error: "invalid_time_range" });
    const result = await getProjectEndpoints(db, req.auth.id, req.params.projectId, range);
    return res.status(result.status).json(result.body);
  }));

  router.get("/:projectId/why-slow", asyncHandler(async (req, res) => {
    const range = req.query.range === undefined ? "24 hours" : req.query.range;
    if (typeof range !== "string") return res.status(400).json({ error: "invalid_time_range" });
    const result = await getProjectWhySlow(db, req.auth.id, req.params.projectId, range);
    return res.status(result.status).json(result.body);
  }));

  router.get("/:projectId/deploys", asyncHandler(async (req, res) => {
    const range = req.query.range === undefined ? "24 hours" : req.query.range;
    if (typeof range !== "string") return res.status(400).json({ error: "invalid_time_range" });
    const result = await getProjectDeploys(db, req.auth.id, req.params.projectId, range);
    return res.status(result.status).json(result.body);
  }));

  router.get("/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isProjectId(id)) return res.status(400).json({ error: "invalid_project_id" });
    const { rows } = await db.query(
      "SELECT id, user_id, name, created_at, updated_at FROM projects WHERE id = $1 AND user_id = $2",
      [id, req.auth.id],
    );
    if (!rows[0]) return res.status(404).json({ error: "project_not_found" });
    return res.json({ project: rows[0] });
  }));

  router.patch("/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isProjectId(id)) return res.status(400).json({ error: "invalid_project_id" });
    const name = projectName(req.body?.name);
    if (!name) return res.status(400).json({ error: "invalid_project_name" });
    const { rows } = await db.query(
      "UPDATE projects SET name = $1, updated_at = now() WHERE id = $2 AND user_id = $3 RETURNING id, user_id, name, created_at, updated_at",
      [name, id, req.auth.id],
    );
    if (!rows[0]) return res.status(404).json({ error: "project_not_found" });
    return res.json({ project: rows[0] });
  }));

  router.delete("/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isProjectId(id)) return res.status(400).json({ error: "invalid_project_id" });
    const result = await db.query(
      "DELETE FROM projects WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, req.auth.id],
    );
    if (result.rows.length === 0) return res.status(404).json({ error: "project_not_found" });
    return res.sendStatus(204);
  }));

  return router;
}
