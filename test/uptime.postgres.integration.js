import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import pg from "pg";
import { createUptimeRouter, createUptimeWorker } from "../lib/uptime.js";

test("monitor goes down and recovers, and other users cannot see it", async (t) => {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const email = `uptime-${Date.now()}@example.com`;
  const user = (await db.query("INSERT INTO users (name, email, password_hash) VALUES ('t', $1, 'x') RETURNING id", [email])).rows[0];
  const project = (await db.query("INSERT INTO projects (user_id, name) VALUES ($1, 'uptime') RETURNING id", [user.id])).rows[0];
  let userId = user.id;
  const app = express();
  app.use(express.json(), (req, _res, next) => { req.auth = { id: userId }; next(); }, createUptimeRouter(db));
  const server = app.listen(0);
  t.after(async () => {
    server.close();
    await db.query("DELETE FROM projects WHERE id = $1", [project.id]);
    await db.query("DELETE FROM users WHERE id = $1", [user.id]);
    await db.end();
  });
  const base = `http://127.0.0.1:${server.address().port}/${project.id}/monitors`;
  const created = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://example.com/health", interval_seconds: 60 }) });
  assert.equal(created.status, 201);

  let ok = false;
  const worker = createUptimeWorker(db, { check: async () => ({ ok, statusCode: ok ? 200 : 503, error: null, ms: 5 }) });
  const step = async () => {
    await db.query("UPDATE uptime_monitors SET next_check_at = now() WHERE project_id = $1", [project.id]);
    await worker.runOnce();
    return (await (await fetch(base)).json()).monitors[0];
  };
  assert.equal((await step()).status, "unknown");
  assert.equal((await step()).status, "down");
  ok = true;
  const recovered = await step();
  assert.equal(recovered.status, "up");
  assert.ok(Math.abs(recovered.uptime_24h - 100 / 3) < 0.01);

  userId = "999999999";
  assert.equal((await fetch(base)).status, 404);
});
