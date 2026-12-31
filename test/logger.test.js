import assert from "node:assert/strict";
import test from "node:test";
import { createLogger } from "../lib/logger.js";

test("structured logger emits only allowlisted operational fields", () => {
  const output = [];
  const logger = createLogger({ log: (line) => output.push(line), warn: (line) => output.push(line), error: (line) => output.push(line) });
  logger.error("request_failed", {
    errorCode: "XX000", ruleId: 12, apiKey: "secret-api-key", token: "secret-token",
    url: "https://hooks.slack.com/services/private", message: "sensitive details",
  });
  assert.equal(output.length, 1);
  assert.deepEqual(JSON.parse(output[0]), {
    timestamp: JSON.parse(output[0]).timestamp, level: "error", event: "request_failed", errorCode: "XX000", ruleId: 12,
  });
  assert.equal(output[0].includes("secret-api-key"), false);
  assert.equal(output[0].includes("secret-token"), false);
  assert.equal(output[0].includes("hooks.slack.com"), false);
});
