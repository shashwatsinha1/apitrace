import express from "express";
import pg from "pg";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { startMonitor } from "../server.js";
import { apiTracker } from "../sdk/dist/esm/index.js";

if (!process.env.DATABASE_URL || !process.env.AUTH_TOKEN_SECRET) {
  throw new Error("DATABASE_URL and AUTH_TOKEN_SECRET are required in .env.");
}

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const unique = randomBytes(8).toString("hex");
const routePattern = `/__sdk_verify_${unique}/:id`;
const email = `sdk-verify-${unique}@example.invalid`;
const password = randomBytes(24).toString("base64url");
let userId;
let projectId;
let middleware;
let appServer;
const monitorServer = startMonitor(4000, "127.0.0.1");
await once(monitorServer, "listening");

async function jsonRequest(url, { token, cookie, csrf, body, method = "GET" } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
      ...(cookie || url.endsWith("/v1/auth/signup") || url.endsWith("/v1/auth/login")
        ? { Origin: "http://127.0.0.1:5173" }
        : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { response, body: response.status === 204 ? null : await response.json() };
}

try {
  const monitorUrl = "http://127.0.0.1:4000";
  const signup = await jsonRequest(`${monitorUrl}/v1/auth/signup`, {
    method: "POST",
    body: { name: "SDK verification", email, password },
  });
  if (signup.response.status !== 201) throw new Error("Signup failed.");
  userId = signup.body.user.id;

  const login = await jsonRequest(`${monitorUrl}/v1/auth/login`, {
    method: "POST",
    body: { email, password },
  });
  if (login.response.status !== 200) throw new Error("Login failed.");
  const sessionCookie = login.response.headers.get("set-cookie")?.split(";")[0];
  if (!sessionCookie || typeof login.body.csrf_token !== "string") throw new Error("Login session was not created.");

  const projectResponse = await jsonRequest(`${monitorUrl}/v1/projects`, {
    method: "POST",
    cookie: sessionCookie,
    csrf: login.body.csrf_token,
    body: { name: "SDK verification project" },
  });
  if (projectResponse.response.status !== 201) throw new Error("Project creation failed.");
  projectId = projectResponse.body.project.id;

  const keyResponse = await jsonRequest(`${monitorUrl}/v1/projects/${projectId}/keys`, {
    method: "POST",
    cookie: sessionCookie,
    csrf: login.body.csrf_token,
    body: { name: "SDK verification key" },
  });
  if (keyResponse.response.status !== 201) throw new Error("Project API key creation failed.");

  middleware = apiTracker({
    apiKey: keyResponse.body.api_key,
    trackerUrl: monitorUrl,
    batchSize: 1,
    maskIp: true,
  });
  const app = express();
  app.use(middleware);
  app.get(routePattern, (_req, res) => res.json({ ok: true }));
  appServer = app.listen(0, "127.0.0.1");
  await once(appServer, "listening");

  const response = await fetch(`http://127.0.0.1:${appServer.address().port}/__sdk_verify_${unique}/request-1`);
  if (!response.ok) throw new Error("Sample app request failed.");

  let rows = [];
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    ({ rows } = await db.query(
      "SELECT method, route, status_code, response_time_ms, ip FROM request_logs WHERE project_id = $1 AND route = $2 ORDER BY id DESC LIMIT 1",
      [projectId, routePattern],
    ));
    if (rows.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (rows.length !== 1 || rows[0].ip !== "127.0.0.0") throw new Error("Project-scoped SDK log verification failed.");
  console.log("Project-key SDK ingestion verification passed:", rows[0]);
} catch {
  console.error("Project-key SDK ingestion verification failed.");
  process.exitCode = 1;
} finally {
  await middleware?.shutdown();
  if (routePattern) await db.query("DELETE FROM request_logs WHERE route = $1", [routePattern]).catch(() => {});
  if (userId) await db.query("DELETE FROM users WHERE id = $1", [userId]).catch(() => {});
  await db.end();
  if (appServer?.listening) {
    await new Promise((resolve, reject) => appServer.close((error) => error ? reject(error) : resolve()));
  }
  if (monitorServer.listening) {
    await new Promise((resolve, reject) => monitorServer.close((error) => error ? reject(error) : resolve()));
  }
}
