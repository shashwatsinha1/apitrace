import { createHmac } from "node:crypto";

export function hashRateLimitKey(secret, scope, subject) {
  return createHmac("sha256", secret)
    .update(`apitrace-rate-limit\0${scope}\0${subject}`)
    .digest();
}

export async function consumeRateLimit(db, { scope, keyHash, limit, windowSeconds }) {
  const { rows } = await db.query(`
    WITH expired_buckets AS (
      DELETE FROM rate_limit_buckets WHERE window_ends_at <= now() - interval '1 hour' RETURNING 1
    )
    INSERT INTO rate_limit_buckets (scope, key_hash, hit_count, window_ends_at)
    VALUES ($1, $2, 1, now() + ($3 * interval '1 second'))
    ON CONFLICT (scope, key_hash) DO UPDATE SET
      hit_count = CASE
        WHEN rate_limit_buckets.window_ends_at <= now() THEN 1
        ELSE rate_limit_buckets.hit_count + 1
      END,
      window_ends_at = CASE
        WHEN rate_limit_buckets.window_ends_at <= now() THEN now() + ($3 * interval '1 second')
        ELSE rate_limit_buckets.window_ends_at
      END,
      updated_at = now()
    RETURNING hit_count, window_ends_at
  `, [scope, keyHash, windowSeconds]);
  const hitCount = Number(rows[0].hit_count);
  const retryAfterSeconds = Math.max(1, Math.ceil((new Date(rows[0].window_ends_at).getTime() - Date.now()) / 1000));
  return { allowed: hitCount <= limit, retryAfterSeconds };
}

export async function clearRateLimit(db, scope, keyHash) {
  await db.query("DELETE FROM rate_limit_buckets WHERE scope = $1 AND key_hash = $2", [scope, keyHash]);
}
