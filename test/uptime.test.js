import test from "node:test";
import assert from "node:assert/strict";
import { checkUrl, createUptimeWorker, isPublicAddress, parseMonitorUrl } from "../lib/uptime.js";

test("private and internal targets are rejected", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  assert.equal(isPublicAddress("8.8.8.8"), true);
  for (const url of ["http://localhost", "http://127.1", "http://[::1]/", "ftp://example.com", "https://example.com:8080"]) {
    assert.equal(parseMonitorUrl(url), null, url);
  }
  assert.equal((await checkUrl("http://169.254.169.254/")).error, "BLOCKED_URL");
});

test("monitor is marked down on the second consecutive failure", async () => {
  for (const [failures, expected] of [[0, "up"], [1, "down"]]) {
    let saved;
    const db = { async query(sql, params) {
      if (sql.includes("SKIP LOCKED")) return { rows: [{ id: 1, project_id: 1, url: "https://example.com/", status: "up", consecutive_failures: failures }] };
      if (sql.startsWith("UPDATE uptime_monitors SET status")) saved = params[1];
      return { rows: [] };
    } };
    await createUptimeWorker(db, { check: async () => ({ ok: false, statusCode: 500, error: null, ms: 1 }) }).runOnce();
    assert.equal(saved, expected);
  }
});
