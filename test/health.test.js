import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-health-test-secret-32-bytes";

async function withServer(t, db) {
  const server = createMonitorApp({ db, tokenSecret }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("liveness does not query the database; readiness caches a generic database result", async (t) => {
  let queries = 0;
  const db = { async query(sql) { queries += 1; assert.equal(sql, "SELECT 1"); return { rows: [{ "?column?": 1 }] }; } };
  const origin = await withServer(t, db);
  const live = await fetch(`${origin}/health`);
  assert.equal(live.status, 200);
  assert.deepEqual(await live.json(), { status: "ok" });
  assert.equal(queries, 0);
  const readyA = await fetch(`${origin}/health/ready`);
  const readyB = await fetch(`${origin}/health/ready`);
  assert.equal(readyA.status, 200);
  assert.equal(readyB.status, 200);
  assert.deepEqual(await readyB.json(), { status: "ready" });
  assert.equal(queries, 1);
});

test("readiness failure exposes no database details", async (t) => {
  const origin = await withServer(t, { async query() { throw new Error("password=private database detail"); } });
  const response = await fetch(`${origin}/health/ready`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "unavailable" });
});
