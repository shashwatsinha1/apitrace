import { rateLimit } from "express-rate-limit";
import { LIMITS } from "./limits.js";

export function createAuthenticatedUserRateLimiter({
  limit = LIMITS.authenticatedRequestsPerUser,
  windowMs = LIMITS.authenticatedRequestWindowMs,
} = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => `user:${req.auth.id}`,
    handler: (req, res) => {
      const resetAt = req.rateLimit?.resetTime;
      const retryAfterSeconds = resetAt instanceof Date
        ? Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000))
        : Math.max(1, Math.ceil(windowMs / 1000));
      res.set("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({
        error: "rate_limited",
        message: "Too many requests. Try again after the Retry-After delay.",
      });
    },
  });
}
