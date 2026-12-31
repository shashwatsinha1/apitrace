import assert from "node:assert/strict";
import test from "node:test";
import { createWebhookCipher, isSlackWebhookUrl, parseWebhookEncryptionKey } from "../lib/webhook-crypto.js";

test("webhook encryption uses fresh nonces and authenticates project ID", () => {
  const key = Buffer.alloc(32, 9);
  const cipher = createWebhookCipher(key);
  const first = cipher.encrypt("123", "https://hooks.slack.com/services/T/B/secret");
  const second = cipher.encrypt("123", "https://hooks.slack.com/services/T/B/secret");
  assert.match(first, /^v1\./);
  assert.notEqual(first, second);
  assert.equal(cipher.decrypt("123", first), "https://hooks.slack.com/services/T/B/secret");
  assert.throws(() => cipher.decrypt("124", first));
  const parts = first.split(".");
  parts[2] = `${parts[2][0] === "A" ? "B" : "A"}${parts[2].slice(1)}`;
  assert.throws(() => cipher.decrypt("123", parts.join(".")));
});

test("encryption key parsing requires canonical base64 for exactly 32 bytes", () => {
  const encoded = Buffer.alloc(32, 1).toString("base64");
  assert.equal(parseWebhookEncryptionKey(encoded)?.length, 32);
  assert.equal(parseWebhookEncryptionKey("invalid"), null);
  assert.equal(parseWebhookEncryptionKey(Buffer.alloc(31).toString("base64")), null);
});

test("only HTTPS Slack incoming webhook URLs are accepted", () => {
  assert.equal(isSlackWebhookUrl("https://hooks.slack.com/services/T/B/secret"), true);
  for (const value of [
    "http://hooks.slack.com/services/T/B/secret",
    "https://hooks.slack.example/services/T/B/secret",
    "https://user@hooks.slack.com/services/T/B/secret",
    "https://hooks.slack.com:444/services/T/B/secret",
    "https://hooks.slack.com/services/T/B/secret?x=y",
    "https://hooks.slack.com/other/path",
  ]) assert.equal(isSlackWebhookUrl(value), false, value);
});
