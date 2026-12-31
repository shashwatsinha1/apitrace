import { logger } from "./logger.js";

const RETENTION_DAYS = 60;
const BATCH_SIZE = 1000;
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;

const DELETE_EXPIRED_LOGS_SQL = `
  WITH expired_logs AS (
    SELECT id
    FROM request_logs
    WHERE created_at < now() - ($1::int * interval '1 day')
    ORDER BY created_at ASC, id ASC
    LIMIT $2
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM request_logs AS log
  USING expired_logs
  WHERE log.id = expired_logs.id
  RETURNING log.id
`;

export function createRequestLogRetentionJob(db, {
  retentionDays = RETENTION_DAYS,
  batchSize = BATCH_SIZE,
  intervalMs = DAILY_INTERVAL_MS,
  onError = (error) => logger.error("request_log_retention_failed", { errorCode: error?.code }),
} = {}) {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) throw new RangeError("retentionDays must be a positive integer.");
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new RangeError("batchSize must be a positive integer.");
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1) throw new RangeError("intervalMs must be a positive integer.");

  let activeRun;
  let interval;

  function runOnce() {
    if (activeRun) return activeRun;
    activeRun = (async () => {
      let totalDeleted = 0;
      while (true) {
        const result = await db.query(DELETE_EXPIRED_LOGS_SQL, [retentionDays, batchSize]);
        const deleted = result.rowCount ?? result.rows.length;
        totalDeleted += deleted;
        if (deleted < batchSize) break;
      }
      await db.query("DELETE FROM project_daily_ingest_usage WHERE usage_date < (now() AT TIME ZONE 'UTC')::date");
      return totalDeleted;
    })().finally(() => { activeRun = undefined; });
    return activeRun;
  }

  function start() {
    if (!interval) {
      interval = setInterval(() => { void runOnce().catch(onError); }, intervalMs);
      interval.unref?.();
    }
    return runOnce().catch((error) => {
      onError(error);
      return 0;
    });
  }

  function stop() {
    if (interval) clearInterval(interval);
    interval = undefined;
  }

  return { start, stop, runOnce };
}
