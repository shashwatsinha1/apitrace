import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const KEY_PREFIX_PATTERN = /^ad_live_[a-f0-9]{12}$/;
const KEY_PATTERN = /^(ad_live_[a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;

export function createProjectApiKey() {
  const prefix = `ad_live_${randomBytes(6).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  const key = `${prefix}_${secret}`;
  const keyHash = createHash("sha256").update(key, "utf8").digest();
  return { key, keyPrefix: prefix, keyHash };
}

export function readApiKeyPrefix(key) {
  if (typeof key !== "string" || key.length > 100) return null;
  const match = KEY_PATTERN.exec(key);
  if (!match || !KEY_PREFIX_PATTERN.test(match[1])) return null;
  return match[1];
}

export function verifyProjectApiKey(candidate, providedKey) {
  const prefix = readApiKeyPrefix(providedKey);
  if (!prefix || !candidate || candidate.key_prefix !== prefix) return false;
  const expected = Buffer.isBuffer(candidate.key_hash) ? candidate.key_hash : Buffer.from(candidate.key_hash ?? []);
  const actual = createHash("sha256").update(providedKey, "utf8").digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
