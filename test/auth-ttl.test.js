import assert from "node:assert/strict";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";

test("login access token lifetime is eight hours", () => {
  const token = createAccessToken("1", "auth-ttl-test-secret-with-at-least-32-bytes", 1_000);
  const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  assert.equal(payload.exp - payload.iat, 8 * 60 * 60);
});
