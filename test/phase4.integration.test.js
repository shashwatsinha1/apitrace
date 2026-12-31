import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import pg from "pg";
import test, { after, before } from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createMonitorApp } from "../server.js";

const { Pool } = pg;
const tokenSecret = process.env.AUTH_TOKEN_SECRET;
const unique = randomUUID();
const emailA = `phase4-a-${unique}@example.invalid`;
const emailB = `phase4-b-${unique}@example.invalid`;
const passwordA = `Pa-${randomBytes(20).toString("base64url")}`;
const passwordB = `Pb-${randomBytes(20).toString("base64url")}`;
const logsToCleanup = [`/${unique}/owned`, `/${unique}/rotated-key`, `/${unique}/project-b`];
let db;
let server;
let origin;

async function request(path, { method = "GET", token, cookie, csrf, body, apiKey, headers = {} } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...(path.startsWith("/v1/auth/") && method !== "GET" ? { Origin: "http://localhost:5173" } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = response.status === 204 ? "" : await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { response, data };
}

before(async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must be set in .env");
  assert.ok(tokenSecret && Buffer.byteLength(tokenSecret, "utf8") >= 32, "AUTH_TOKEN_SECRET must be set in .env");
  db = new Pool({ connectionString: process.env.DATABASE_URL });
  const app = createMonitorApp({ db, tokenSecret });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (db) {
    await db.query("DELETE FROM request_logs WHERE route = ANY($1::text[])", [logsToCleanup]).catch(() => {});
    await db.query("DELETE FROM users WHERE email = ANY($1::text[])", [[emailA, emailB]]).catch(() => {});
    await db.end();
  }
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
});

test("Phase 4 auth, project ownership, project keys, scoped ingest and stats", async () => {
  assert.equal((await request("/v1/auth/login", {
    method: "POST", body: { email: emailA, password: "wrong-password" }, headers: { Origin: "https://attacker.example" },
  })).response.status, 403);
  const signupA = await request("/v1/auth/signup", {
    method: "POST",
    body: { name: "Owner A", email: emailA.toUpperCase(), password: passwordA },
  });
  assert.equal(signupA.response.status, 201);
  assert.equal(signupA.data.user.email, emailA);
  assert.equal("password_hash" in signupA.data.user, false);
  const storedPassword = await db.query("SELECT password_hash FROM users WHERE id = $1", [signupA.data.user.id]);
  assert.match(storedPassword.rows[0].password_hash, /^\$2[aby]\$12\$/);
  assert.notEqual(storedPassword.rows[0].password_hash, passwordA);

  const duplicate = await request("/v1/auth/signup", {
    method: "POST",
    body: { name: "Duplicate", email: emailA, password: passwordA },
  });
  assert.equal(duplicate.response.status, 409);

  const wrongPassword = await request("/v1/auth/login", {
    method: "POST",
    body: { email: emailA, password: "Incorrect-password-123" },
  });
  assert.equal(wrongPassword.response.status, 401);

  const loginA = await request("/v1/auth/login", {
    method: "POST",
    body: { email: emailA, password: passwordA },
  });
  assert.equal(loginA.response.status, 200);
  assert.equal(loginA.response.headers.get("cache-control"), "no-store");
  assert.equal(typeof loginA.data.csrf_token, "string");
  const cookieA = loginA.response.headers.get("set-cookie").split(";")[0];
  assert.match(loginA.response.headers.get("set-cookie"), /HttpOnly/i);
  assert.match(loginA.response.headers.get("set-cookie"), /Secure/i);
  const tokenA = createAccessToken(signupA.data.user.id, tokenSecret);
  assert.equal((await request("/v1/projects", { method: "POST", cookie: cookieA, body: { name: "Blocked without CSRF" } })).response.status, 403);
  const cookieProject = await request("/v1/projects", {
    method: "POST", cookie: cookieA, csrf: loginA.data.csrf_token, body: { name: "Cookie session" },
    headers: { Origin: "http://localhost:5173" },
  });
  assert.equal(cookieProject.response.status, 201);
  assert.equal((await request(`/v1/projects/${cookieProject.data.project.id}`, { method: "DELETE", token: tokenA })).response.status, 204);
  const logout = await request("/v1/auth/logout", {
    method: "POST", cookie: cookieA, csrf: loginA.data.csrf_token, headers: { Origin: "http://localhost:5173" },
  });
  assert.equal(logout.response.status, 204);
  assert.match(logout.response.headers.get("set-cookie"), /Expires=Thu, 01 Jan 1970/i);

  const me = await request("/v1/auth/me", { cookie: cookieA });
  assert.equal(me.response.status, 200);
  assert.equal(me.data.user.email, emailA);
  assert.equal("password_hash" in me.data.user, false);
  assert.equal((await request("/v1/auth/me", { token: "not.a.token" })).response.status, 401);
  const expiredToken = createAccessToken(signupA.data.user.id, tokenSecret, Math.floor(Date.now() / 1000) - 9 * 60 * 60);
  assert.equal((await request("/v1/auth/me", { token: expiredToken })).response.status, 401);
  assert.equal((await request("/v1/projects")).response.status, 401);

  const signupB = await request("/v1/auth/signup", {
    method: "POST",
    body: { name: "Owner B", email: emailB, password: passwordB },
  });
  assert.equal(signupB.response.status, 201);
  const loginB = await request("/v1/auth/login", {
    method: "POST",
    body: { email: emailB, password: passwordB },
  });
  assert.equal(loginB.response.status, 200);
  const tokenB = createAccessToken(signupB.data.user.id, tokenSecret);

  const projectAResponse = await request("/v1/projects", {
    method: "POST", token: tokenA, body: { name: "Project A" },
  });
  const projectBResponse = await request("/v1/projects", {
    method: "POST", token: tokenB, body: { name: "Project B" },
  });
  assert.equal(projectAResponse.response.status, 201);
  assert.equal(projectBResponse.response.status, 201);
  const projectA = projectAResponse.data.project;
  const projectB = projectBResponse.data.project;

  assert.equal((await request("/v1/projects", { method: "POST", token: tokenA, body: { name: "   " } })).response.status, 400);
  assert.equal((await request(`/v1/projects/${projectA.id}`, { token: tokenA })).response.status, 200);
  assert.equal((await request(`/v1/projects/${projectA.id}`, { token: tokenB })).response.status, 404);
  assert.equal((await request(`/v1/projects/${projectA.id}`, { method: "PATCH", token: tokenB, body: { name: "stolen" } })).response.status, 404);
  assert.equal((await request(`/v1/projects/${projectA.id}`, { method: "DELETE", token: tokenB })).response.status, 404);
  assert.equal((await request(`/v1/projects/${projectB.id}`, { method: "PATCH", token: tokenA, body: { name: "stolen" } })).response.status, 404);

  const listA = await request("/v1/projects", { token: tokenA });
  assert.equal(listA.response.status, 200);
  assert.deepEqual(listA.data.projects.map((project) => project.id), [projectA.id]);
  const updateA = await request(`/v1/projects/${projectA.id}`, {
    method: "PATCH", token: tokenA, body: { name: "Project A updated" },
  });
  assert.equal(updateA.response.status, 200);
  assert.equal(updateA.data.project.name, "Project A updated");

  const keyCreated = await request(`/v1/projects/${projectA.id}/keys`, {
    method: "POST", token: tokenA, body: { name: "Primary" },
  });
  assert.equal(keyCreated.response.status, 201);
  assert.equal(keyCreated.response.headers.get("cache-control"), "no-store");
  const keyA = keyCreated.data.api_key;
  assert.match(keyA, /^ad_live_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$/);
  assert.match(keyCreated.data.key_prefix, /^ad_live_[a-f0-9]{12}$/);
  assert.equal((await request(`/v1/projects/${projectB.id}/keys`, { token: tokenA })).response.status, 404);

  const listedKeys = await request(`/v1/projects/${projectA.id}/keys`, { token: tokenA });
  assert.equal(listedKeys.response.status, 200);
  assert.equal(listedKeys.data.api_keys.length, 1);
  assert.equal("api_key" in listedKeys.data.api_keys[0], false);
  assert.equal("key_hash" in listedKeys.data.api_keys[0], false);
  assert.equal(JSON.stringify(listedKeys.data).includes(keyA), false);
  const storedKey = await db.query("SELECT key_hash FROM api_keys WHERE id = $1", [keyCreated.data.id]);
  assert.deepEqual(storedKey.rows[0].key_hash, createHash("sha256").update(keyA).digest());

  const legacyKey = process.env.MONITOR_API_KEY || "legacy-global-key-must-not-authenticate";
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: legacyKey, body: [] })).response.status, 401);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: "wrong-key", body: [] })).response.status, 401);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: keyA, body: [{ method: "GET", route: "/bad", status: 700, ms: 1 }] })).response.status, 400);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: keyA, body: Array.from({ length: 501 }, () => ({ method: "GET", route: "/too-many", status: 200, ms: 1 })) })).response.status, 400);

  const ingestBody = [{ method: "GET", route: logsToCleanup[0], status: 200, ms: 8.25, at: new Date().toISOString(), ip: "127.0.0.0", project_id: projectB.id }];
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: keyA, body: ingestBody })).response.status, 202);
  const storedLog = await db.query("SELECT project_id, route, ip FROM request_logs WHERE route = $1", [logsToCleanup[0]]);
  assert.equal(storedLog.rows[0].project_id, projectA.id);
  assert.equal(storedLog.rows[0].ip, "127.0.0.0");

  const statsA = await request(`/v1/projects/${projectA.id}/stats`, { token: tokenA });
  assert.equal(statsA.response.status, 200);
  assert.equal(statsA.data[0].total, 1);
  assert.equal((await request(`/v1/projects/${projectA.id}/stats`, { token: tokenB })).response.status, 404);
  assert.equal((await request(`/stats?project_id=${projectA.id}`, { token: tokenB })).response.status, 404);
  assert.deepEqual((await request(`/v1/projects/${projectB.id}/stats`, { token: tokenB })).data, []);

  const rotated = await request(`/v1/projects/${projectA.id}/keys/${keyCreated.data.id}/rotate`, {
    method: "POST", token: tokenA, body: { name: "Rotated" },
  });
  assert.equal(rotated.response.status, 201);
  const keyB = rotated.data.api_key;
  assert.notEqual(keyB, keyA);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: keyA, body: [] })).response.status, 401);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: keyB, body: [{ method: "POST", route: logsToCleanup[1], status: 201, ms: 3 }] })).response.status, 202);
  assert.equal((await request(`/v1/projects/${projectA.id}/keys/${rotated.data.id}`, { method: "DELETE", token: tokenA })).response.status, 204);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: keyB, body: [] })).response.status, 401);

  const otherProjectKey = await request(`/v1/projects/${projectB.id}/keys`, {
    method: "POST", token: tokenB, body: { name: "Project B key" },
  });
  assert.equal(otherProjectKey.response.status, 201);
  assert.equal((await request(`/v1/projects/${projectB.id}/keys/${otherProjectKey.data.id}/rotate`, { method: "POST", token: tokenA, body: {} })).response.status, 404);
  assert.equal((await request("/v1/ingest", { method: "POST", apiKey: otherProjectKey.data.api_key, body: [{ method: "GET", route: logsToCleanup[2], status: 200, ms: 1, project_id: projectA.id }] })).response.status, 202);
  const projectBLog = await db.query("SELECT project_id FROM request_logs WHERE route = $1", [logsToCleanup[2]]);
  assert.equal(projectBLog.rows[0].project_id, projectB.id);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const failed = await request("/v1/auth/login", { method: "POST", body: { email: emailA, password: "wrong-password" } });
    assert.equal(failed.response.status, 401);
  }
  const limited = await request("/v1/auth/login", { method: "POST", body: { email: emailA, password: "wrong-password" } });
  assert.equal(limited.response.status, 429);
  assert.ok(Number(limited.response.headers.get("retry-after")) > 0);

  const deletedProject = await request(`/v1/projects/${projectA.id}`, { method: "DELETE", token: tokenA });
  assert.equal(deletedProject.response.status, 204);
  const preserved = await db.query("SELECT id, project_id FROM request_logs WHERE route = $1", [logsToCleanup[0]]);
  assert.equal(preserved.rows.length, 1);
  assert.equal(preserved.rows[0].project_id, null);
  assert.equal((await request(`/v1/projects/${projectA.id}`, { token: tokenA })).response.status, 404);
});
