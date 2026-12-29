import express from "express";
import { createProjectApiKey } from "./api-keys.js";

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

export function createProjectRouter(db) {
  const router = express.Router();

  router.post("/", asyncHandler(async (req, res) => {
    const name = projectName(req.body?.name);
    if (!name) return res.status(400).json({ error: "invalid_project_name" });
    const { rows } = await db.query(
      "INSERT INTO projects (user_id, name) VALUES ($1, $2) RETURNING id, user_id, name, created_at, updated_at",
      [req.auth.id, name],
    );
    return res.status(201).json({ project: rows[0] });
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
    const owned = await db.query(
      "SELECT id FROM projects WHERE id = $1 AND user_id = $2",
      [projectId, req.auth.id],
    );
    if (owned.rows.length === 0) return res.status(404).json({ error: "project_not_found" });

    const generated = createProjectApiKey();
    const { rows } = await db.query(
      "INSERT INTO api_keys (project_id, name, key_prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id, project_id, name, key_prefix, created_at",
      [projectId, name, generated.keyPrefix, generated.keyHash],
    );
    res.set("Cache-Control", "no-store");
    return res.status(201).json({ ...rows[0], api_key: generated.key });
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
