import { createHmac, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import express from "express";

const TOKEN_ISSUER = "api-monitor";
const TOKEN_AUDIENCE = "api-monitor-api";
const TOKEN_TTL_SECONDS = 15 * 60;
const BCRYPT_COST = 12;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_BYTES = 72;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync("dummy-password-not-for-login", BCRYPT_COST);

export function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

export function createAccessToken(userId, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    sub: String(userId),
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    iat: nowSeconds,
    exp: nowSeconds + TOKEN_TTL_SECONDS,
  })).toString("base64url");
  const unsigned = `${header}.${payload}`;
  const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

function verifyAccessToken(token, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", secret).update(unsigned).digest();
  let received;
  try {
    received = Buffer.from(parts[2], "base64url");
  } catch {
    return null;
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;

  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (header.alg !== "HS256" || header.typ !== "JWT") return null;
    if (payload.iss !== TOKEN_ISSUER || payload.aud !== TOKEN_AUDIENCE) return null;
    if (typeof payload.sub !== "string" || !/^[1-9]\d{0,18}$/.test(payload.sub)) return null;
    if (!Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp)) return null;
    if (payload.iat > nowSeconds + 60 || payload.exp <= nowSeconds) return null;
    return { id: payload.sub };
  } catch {
    return null;
  }
}

export function createAuthMiddleware(secret) {
  return (req, res, next) => {
    const header = req.get("authorization") ?? "";
    const match = /^Bearer ([^\s]+)$/.exec(header);
    const identity = match ? verifyAccessToken(match[1], secret) : null;
    if (!identity) return res.status(401).json({ error: "unauthorized" });
    req.auth = identity;
    next();
  };
}

function createLoginLimiter({ limit = 10, windowMs = 15 * 60 * 1000, maxBuckets = 4096 } = {}) {
  const buckets = new Map();
  return {
    check(req, res, next) {
      const key = req.ip || req.socket.remoteAddress || "unknown";
      const now = Date.now();
      let bucket = buckets.get(key);
      if (!bucket || now >= bucket.resetAt) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      if (bucket.count > limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
        res.set("Retry-After", String(retryAfterSeconds));
        return res.status(429).json({ error: "rate_limited" });
      }
      if (buckets.size > maxBuckets) {
        for (const [oldKey, oldBucket] of buckets) {
          if (now >= oldBucket.resetAt) buckets.delete(oldKey);
          if (buckets.size <= maxBuckets) break;
        }
        if (buckets.size > maxBuckets) buckets.delete(buckets.keys().next().value);
      }
      next();
    },
    clear(req) {
      buckets.delete(req.ip || req.socket.remoteAddress || "unknown");
    },
  };
}

function validSignup(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normalizeEmail(body.email);
  const password = body.password;
  if (name.length < 1 || name.length > 100) return null;
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return null;
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) return null;
  return { name, email, password };
}

export function createAuthRouter({ db, tokenSecret }) {
  if (typeof tokenSecret !== "string" || Buffer.byteLength(tokenSecret, "utf8") < 32) {
    throw new Error("AUTH_TOKEN_SECRET must contain at least 32 bytes.");
  }

  const router = express.Router();
  const requireAuth = createAuthMiddleware(tokenSecret);
  const loginLimiter = createLoginLimiter();

  router.post("/signup", async (req, res) => {
    const input = validSignup(req.body);
    if (!input) return res.status(400).json({ error: "invalid_input" });
    try {
      const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
      const { rows } = await db.query(
        "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, name, email, created_at",
        [input.name, input.email, passwordHash],
      );
      return res.status(201).json({ user: rows[0] });
    } catch (error) {
      if (error?.code === "23505") return res.status(409).json({ error: "email_already_registered" });
      return res.status(500).json({ error: "internal_error" });
    }
  });

  router.post("/login", loginLimiter.check, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!email || typeof password !== "string" || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
      await bcrypt.compare("invalid", DUMMY_PASSWORD_HASH);
      return res.status(401).json({ error: "invalid_credentials" });
    }

    try {
      const { rows } = await db.query(
        "SELECT id, name, email, password_hash, created_at FROM users WHERE email = $1",
        [email],
      );
      const user = rows[0];
      const passwordMatches = await bcrypt.compare(password, user?.password_hash ?? DUMMY_PASSWORD_HASH);
      if (!user || !passwordMatches) return res.status(401).json({ error: "invalid_credentials" });
      loginLimiter.clear(req);
      const accessToken = createAccessToken(user.id, tokenSecret);
      res.set("Cache-Control", "no-store");
      return res.json({ token_type: "Bearer", access_token: accessToken, expires_in: TOKEN_TTL_SECONDS, user: {
        id: user.id,
        name: user.name,
        email: user.email,
        created_at: user.created_at,
      } });
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  });

  router.get("/me", requireAuth, async (req, res) => {
    try {
      const { rows } = await db.query(
        "SELECT id, name, email, created_at, updated_at FROM users WHERE id = $1",
        [req.auth.id],
      );
      if (!rows[0]) return res.status(401).json({ error: "unauthorized" });
      return res.json({ user: rows[0] });
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  });

  return router;
}
