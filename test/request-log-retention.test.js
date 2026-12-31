import assert from "node:assert/strict";
import test from "node:test";
import { createRequestLogRetentionJob } from "../lib/request-log-retention.js";

test("retention removes old request logs in ordered batches until fewer than a batch remain", async () => {
  const calls = [];
  const remaining = [2, 2, 1];
  const db = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes("DELETE FROM project_daily_ingest_usage")) return { rowCount: 0 };
      return { rowCount: remaining.shift() };
    },
  };
  const job = createRequestLogRetentionJob(db, { batchSize: 2 });

  assert.equal(await job.runOnce(), 5);
  assert.equal(calls.length, 4);
  for (const call of calls.slice(0, 3)) {
    assert.match(call.sql, /created_at < now\(\) - \(\$1::int \* interval '1 day'\)/);
    assert.match(call.sql, /ORDER BY created_at ASC, id ASC/);
    assert.match(call.sql, /LIMIT \$2[\s\S]*FOR UPDATE SKIP LOCKED/);
    assert.deepEqual(call.values, [60, 2]);
  }
  assert.match(calls[3].sql, /project_daily_ingest_usage/);
});

test("overlapping retention runs share one active batch loop", async () => {
  let queries = 0;
  const db = {
    query() {
      queries += 1;
      return Promise.resolve({ rowCount: 0 });
    },
  };
  const job = createRequestLogRetentionJob(db);
  const first = job.runOnce();
  const second = job.runOnce();
  assert.equal(first, second);
  assert.equal(queries, 1);
  assert.equal(await first, 0);
  assert.equal(queries, 2);
});
