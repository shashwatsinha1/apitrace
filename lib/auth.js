import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import express from "express";
import { clearRateLimit, consumeRateLimit, hashRateLimitKey } from "./rate-limit.js";
import { LIMITS } from "./limits.js";

const TOKEN_ISSUER = "api-monitor";
const TOKEN_AUDIENCE = "api-monitor-api";
const TOKEN_TTL_SECONDS = 8 * 60 * 60;
const BCRYPT_COST = 12;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_BYTES = 72;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync("dummy-password-not-for-login", BCRYPT_COST);
export const SESSION_COOKIE = "__Host-apitrace-session";

export function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

export function createAccessToken(userId, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: String(userId), iss: TOKEN_ISSUER, aud: TOKEN_AUDIENCE,
    iat: nowSeconds, exp: nowSeconds + TOKEN_TTL_SECONDS })).toString("base64url");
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
  try { received = Buffer.from(parts[2], "base64url"); } catch { return null; }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (header.alg !== "HS256" || header.typ !== "JWT" || payload.iss !== TOKEN_ISSUER || payload.aud !== TOKEN_AUDIENCE) return null;
    if (typeof payload.sub !== "string" || !/^[1-9]\d{0,18}$/.test(payload.sub)) return null;
    if (!Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) || payload.iat > nowSeconds + 60 || payload.exp <= nowSeconds) return null;
    return { id: payload.sub };
  } catch { return null; }
}

function readCookie(req, name) {
  const cookie = req.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(separator + 1).trim()); } catch { return null; }
  }
  return null;
}

function csrfToken(userId, secret) {
  const expires = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  const nonce = randomBytes(18).toString("base64url");
  const value = `${userId}.${expires}.${nonce}`;
  return `${Buffer.from(value).toString("base64url")}.${createHmac("sha256", secret).update(value).digest("base64url")}`;
}

function validCsrfToken(token, userId, secret) {
  if (typeof token !== "string" || token.length > 512) return false;
  const [encoded, signature, extra] = token.split(".");
  if (!encoded || !signature || extra) return false;
  let value;
  let actual;
  try { value = Buffer.from(encoded, "base64url").toString("utf8"); actual = Buffer.from(signature, "base64url"); } catch { return false; }
  const expected = createHmac("sha256", secret).update(value).digest();
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  const [tokenUserId, expiry, nonce, extraValue] = value.split(".");
  return tokenUserId === String(userId) && Number(expiry) > Math.floor(Date.now() / 1000) && Boolean(nonce) && !extraValue;
}

function allowedOrigin(req, origins) {
  const origin = req.get("origin");
  return typeof origin === "string" && origins.has(origin);
}

function requireAllowedOrigin(origins) {
  return (req, res, next) => allowedOrigin(req, origins)
    ? next()
    : res.status(403).json({ error: "origin_not_allowed" });
}

export function createCsrfMiddleware(secret, origins) {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const authorization = /^Bearer ([^\s]+)$/.exec(req.get("authorization") ?? "");
    const cookieToken = readCookie(req, SESSION_COOKIE);
    if (!cookieToken || authorization) return next();
    const identity = verifyAccessToken(cookieToken, secret);
    if (!identity || !allowedOrigin(req, origins) || !validCsrfToken(req.get("x-csrf-token"), identity.id, secret)) {
      return res.status(403).json({ error: "csrf_failed" });
    }
    return next();
  };
}

export function createAuthMiddleware(secret) {
  return (req, res, next) => {
    const header = req.get("authorization") ?? "";
    const match = /^Bearer ([^\s]+)$/.exec(header);
    const cookieToken = readCookie(req, SESSION_COOKIE);
    const identity = verifyAccessToken(match?.[1] ?? cookieToken, secret);
    if (!identity) return res.status(401).json({ error: "unauthorized" });
    req.auth = identity;
    req.authViaCookie = !match && Boolean(cookieToken);
    next();
  };
}

function validSignup(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normalizeEmail(body.email);
  const password = body.password;
  if (name.length < 1 || name.length > 100 || email.length > 254 || !EMAIL_PATTERN.test(email)) return null;
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) return null;
  return { name, email, password };
}

function sendRateLimited(res, retryAfterSeconds) {
  res.set("Retry-After", String(retryAfterSeconds));
  return res.status(429).json({ error: "rate_limited" });
}

export function createAuthRouter({ db, tokenSecret, authenticatedUserLimiter = (_req, _res, next) => next(),
  allowedOrigins = new Set(["http://localhost:5173", "http://127.0.0.1:5173"]) }) {
  if (typeof tokenSecret !== "string" || Buffer.byteLength(tokenSecret, "utf8") < 32) throw new Error("AUTH_TOKEN_SECRET must contain at least 32 bytes.");
  const router = express.Router();
  const requireAuth = createAuthMiddleware(tokenSecret);
  const checkOrigin = requireAllowedOrigin(allowedOrigins);

  router.post("/signup", checkOrigin, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const keyHash = hashRateLimitKey(tokenSecret, "signup_account", email || "invalid-account");
    try {
      const rate = await consumeRateLimit(db, { scope: "signup_account", keyHash, limit: LIMITS.signupAttemptsPerEmail, windowSeconds: LIMITS.signupWindowSeconds });
      if (!rate.allowed) return sendRateLimited(res, rate.retryAfterSeconds);
      const input = validSignup(req.body);
      if (!input) return res.status(400).json({ error: "invalid_input" });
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

  router.post("/login", checkOrigin, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const keyHash = hashRateLimitKey(tokenSecret, "login_account", email || "invalid-account");
    try {
      const rate = await consumeRateLimit(db, { scope: "login_account", keyHash, limit: LIMITS.loginAttemptsPerEmail, windowSeconds: LIMITS.loginWindowSeconds });
      if (!rate.allowed) return sendRateLimited(res, rate.retryAfterSeconds);
      const password = req.body?.password;
      if (!email || typeof password !== "string" || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
        await bcrypt.compare("invalid", DUMMY_PASSWORD_HASH);
        return res.status(401).json({ error: "invalid_credentials" });
      }
      const { rows } = await db.query("SELECT id, name, email, password_hash, created_at FROM users WHERE email = $1", [email]);
      const user = rows[0];
      const passwordMatches = await bcrypt.compare(password, user?.password_hash ?? DUMMY_PASSWORD_HASH);
      if (!user || !passwordMatches) return res.status(401).json({ error: "invalid_credentials" });
      await clearRateLimit(db, "login_account", keyHash);
      const token = createAccessToken(user.id, tokenSecret);
      res.cookie(SESSION_COOKIE, token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: TOKEN_TTL_SECONDS * 1000 });
      res.set("Cache-Control", "no-store");
      return res.json({ csrf_token: csrfToken(user.id, tokenSecret), user: { id: user.id, name: user.name, email: user.email, created_at: user.created_at } });
    } catch {
      return res.status(500).json({ error: "internal_error" });
    }
  });

  router.get("/me", requireAuth, authenticatedUserLimiter, async (req, res) => {
    try {
      const { rows } = await db.query("SELECT id, name, email, created_at, updated_at FROM users WHERE id = $1", [req.auth.id]);
      if (!rows[0]) return res.status(401).json({ error: "unauthorized" });
      res.set("Cache-Control", "no-store");
      return res.json({ user: rows[0], csrf_token: req.authViaCookie ? csrfToken(req.auth.id, tokenSecret) : null });
    } catch { return res.status(500).json({ error: "internal_error" }); }
  });

  router.post("/logout", requireAuth, authenticatedUserLimiter, createCsrfMiddleware(tokenSecret, allowedOrigins), (req, res) => {
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    res.set("Cache-Control", "no-store");
    return res.sendStatus(204);
  });
  return router;
}
