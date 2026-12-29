import express from "express";
import pg from "pg";
import { once } from "node:events";
import { startMonitor } from "../server.js";
import { apiTracker } from "../dist/esm/index.js";

if (!process.env.DATABASE_URL || !process.env.MONITOR_API_KEY) {
  throw new Error("DATABASE_URL and MONITOR_API_KEY are required in .env.");
}

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const unique = Date.now().toString(36);
const routePattern = `/__sdk_verify_${unique}/:id`;
const monitorServer = startMonitor(0);
await once(monitorServer, "listening");
const monitorPort = monitorServer.address().port;

const middleware = apiTracker({
  apiKey: process.env.MONITOR_API_KEY,
  trackerUrl: `http://127.0.0.1:${monitorPort}`,
  batchSize: 1,
  maskIp: true,
});
const app = express();
app.use(middleware);
app.get(routePattern, (_req, res) => res.json({ ok: true }));
const appServer = app.listen(0, "127.0.0.1");
await once(appServer, "listening");

try {
  const response = await fetch(`http://127.0.0.1:${appServer.address().port}/__sdk_verify_${unique}/request-1`);
  if (!response.ok) throw new Error(`Sample app returned HTTP ${response.status}.`);

  let rows = [];
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    ({ rows } = await db.query(
      "SELECT method, route, status_code, response_time_ms, ip FROM request_logs WHERE route = $1 ORDER BY id DESC LIMIT 1",
      [routePattern],
    ));
    if (rows.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (rows.length !== 1) throw new Error("SDK log did not arrive in request_logs within 5 seconds.");
  if (rows[0].ip !== "127.0.0.0") throw new Error("Masked client IP was not persisted by the backend.");
  console.log("SDK end-to-end verification passed:", rows[0]);
} catch (error) {
  console.error("SDK end-to-end verification failed:", error.message);
  process.exitCode = 1;
} finally {
  await middleware.shutdown();
  await db.query("DELETE FROM request_logs WHERE route = $1", [routePattern]);
  await db.end();
  await Promise.all([
    new Promise((resolve, reject) => appServer.close((error) => error ? reject(error) : resolve())),
    new Promise((resolve, reject) => monitorServer.close((error) => error ? reject(error) : resolve())),
  ]);
}
