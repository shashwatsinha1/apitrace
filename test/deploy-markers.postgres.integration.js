import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import pg from "pg";
import test from "node:test";
import { createProjectApiKey } from "../lib/api-keys.js";
import { hashRateLimitKey } from "../lib/rate-limit.js";
import { createMonitorApp } from "../server.js";

test("PostgreSQL accepts deploy-marker rate-limit scope and stores a marker", async (t) => {
  const tokenSecret = process.env.AUTH_TOKEN_SECRET;
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must be set for this PostgreSQL integration test");
  assert.ok(tokenSecret && Buffer.byteLength(tokenSecret, "utf8") >= 32, "AUTH_TOKEN_SECRET must be set for this PostgreSQL integration test");

  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let server;
  let userId;
  let apiKeyId;
  const apiKey = createProjectApiKey();
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    if (apiKeyId !== undefined) {
      await db.query("DELETE FROM rate_limit_buckets WHERE scope = $1 AND key_hash = $2", [
        "deploy_marker_key", hashRateLimitKey(tokenSecret, "deploy_marker_key", String(apiKeyId)),
      ]).catch(() => {});
    }
    if (userId !== undefined) await db.query("DELETE FROM users WHERE id = $1", [userId]).catch(() => {});
    await db.end();
  });

  const unique = randomUUID();
  const user = await db.query(
    "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id",
    ["Deploy marker CI test", `deploy-marker-${unique}@example.invalid`, "not-used-by-this-test"],
  );
  userId = user.rows[0].id;
  const project = await db.query(
    "INSERT INTO projects (user_id, name) VALUES ($1, $2) RETURNING id",
    [userId, "Deploy marker CI test"],
  );
  const createdKey = await db.query(
    "INSERT INTO api_keys (project_id, name, key_prefix, key_hash) VALUES ($1, $2, $3, $4) RETURNING id",
    [project.rows[0].id, "CI deploy marker", apiKey.keyPrefix, apiKey.keyHash],
  );
  apiKeyId = createdKey.rows[0].id;

  const app = createMonitorApp({ db, tokenSecret });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/deploys`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ version: "ci-test-version", note: "postgres integration" }),
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.deploy.project_id, String(project.rows[0].id));
  assert.equal(body.deploy.version, "ci-test-version");

  const stored = await db.query("SELECT version FROM deploy_markers WHERE project_id = $1", [project.rows[0].id]);
  assert.deepEqual(stored.rows.map((row) => row.version), ["ci-test-version"]);
});
