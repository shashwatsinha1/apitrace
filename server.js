import express from "express";
import pg from "pg";
import { pathToFileURL } from "node:url";

const app = express();
app.use(express.json({ limit: "256kb" }));

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
db.on("error", (err) => console.error("DB error:", err.message));

app.post("/v1/ingest", async (req, res) => {
  const key = process.env.MONITOR_API_KEY;
  if (!key || req.headers.authorization !== `Bearer ${key}`) return res.sendStatus(401);

  const logs = req.body;
  const valid = Array.isArray(logs) && logs.length <= 500 && logs.every((l) => {
    const hasValidTimestamp = l?.at === undefined ||
      (typeof l.at === "string" && Number.isFinite(Date.parse(l.at)));
    const hasValidIp = l?.ip === undefined ||
      (typeof l.ip === "string" && l.ip.length <= 64);
    return typeof l?.method === "string" && l.method.length > 0 && l.method.length <= 32 &&
      typeof l.route === "string" && l.route.length > 0 && l.route.length <= 2048 &&
      Number.isInteger(l.status) && l.status >= 100 && l.status <= 599 &&
      typeof l.ms === "number" && Number.isFinite(l.ms) && l.ms >= 0 && hasValidTimestamp && hasValidIp;
  });
  if (!valid) return res.status(400).json({ error: "bad data" });

  try {
    await db.query(
      `INSERT INTO request_logs (method, route, status_code, response_time_ms, created_at, ip)
       SELECT m, r, s, t, COALESCE(a, now()), i
       FROM unnest($1::text[], $2::text[], $3::int[], $4::real[], $5::timestamptz[], $6::text[]) AS x(m, r, s, t, a, i)`,
      [logs.map((l) => l.method), logs.map((l) => l.route),
       logs.map((l) => l.status), logs.map((l) => l.ms), logs.map((l) => l.at ?? null),
       logs.map((l) => l.ip ?? null)]
    );
    res.sendStatus(202);
  } catch (err) {
    console.error("Save failed:", err.code, err.message);
    res.sendStatus(500);
  }
});
app.get("/stats", async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT method, route, COUNT(*)::int AS total,
             (COUNT(*) FILTER (WHERE status_code >= 400))::int AS errors,
             ROUND(AVG(response_time_ms)::numeric, 1)::float AS avg_ms
      FROM request_logs GROUP BY method, route ORDER BY avg_ms DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "stats failed" });
  }
});

export function startMonitor(port = 4000, host = "127.0.0.1") {
  const server = app.listen(port, host, () => {
    const address = server.address();
    const actualPort = address && typeof address === "object" ? address.port : port;
    console.log(`Monitor: http://${host}:${actualPort}`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startMonitor();
}
