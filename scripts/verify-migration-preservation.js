import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

try {
  const before = await db.query("SELECT COUNT(*)::bigint AS count, MIN(id) AS min_id, MAX(id) AS max_id FROM request_logs");
  const migrationsUrl = new URL("../migrations/", import.meta.url);
  const files = (await readdir(migrationsUrl)).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) await db.query(await readFile(new URL(file, migrationsUrl), "utf8"));
  const after = await db.query("SELECT COUNT(*)::bigint AS count, MIN(id) AS min_id, MAX(id) AS max_id FROM request_logs");
  assert.deepEqual(after.rows[0], before.rows[0]);
  console.log(`Migration preservation passed: ${before.rows[0].count} existing request log row(s) remain.`);
} finally {
  await db.end();
}
