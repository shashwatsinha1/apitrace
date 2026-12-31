import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createAccessToken } from "../lib/auth.js";
import { createWebhookCipher } from "../lib/webhook-crypto.js";
import { createMonitorApp } from "../server.js";

const tokenSecret = "database-free-project-slack-test-secret";
const projectId = "246";

function createFakeDb() {
  let encrypted = null;
  let hitCount = 0;
  const db = {
    async query(sql, values = []) {
      if (sql.includes("INSERT INTO rate_limit_buckets")) {
        hitCount += 1;
        return { rows: [{ hit_count: hitCount, window_ends_at: new Date(Date.now() + 300_000) }] };
      }
      if (sql.includes("SELECT id, slack_webhook_encrypted FROM projects")) {
        return { rows: values[1] === "1" ? [{ id: projectId, slack_webhook_encrypted: encrypted }] : [] };
      }
      if (sql.includes("SELECT name, slack_webhook_encrypted FROM projects")) {
        return { rows: values[1] === "1" ? [{ name: "<Billing & API>", slack_webhook_encrypted: encrypted }] : [] };
      }
      if (sql.includes("SELECT id FROM projects")) return { rows: values[1] === "1" ? [{ id: projectId }] : [] };
      if (sql.startsWith("UPDATE projects SET slack_webhook_encrypted = $1")) { encrypted = values[0]; return { rows: [] }; }
      if (sql.startsWith("UPDATE projects SET slack_webhook_encrypted = NULL")) {
        if (values[1] !== "1") return { rows: [] };
        encrypted = null;
        return { rows: [{ id: projectId }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    get encrypted() { return encrypted; },
  };
  return db;
}

test("Slack webhook settings are owner scoped, encrypted, redacted, and test posts do not follow redirects", async (t) => {
  const db = createFakeDb();
  const webhookCipher = createWebhookCipher(Buffer.alloc(32, 4));
  const calls = [];
  const app = createMonitorApp({ db, tokenSecret, webhookCipher, slackFetchImpl: async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 200 };
  } });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const owner = createAccessToken("1", tokenSecret);
  const other = createAccessToken("2", tokenSecret);
  const request = (path, { method = "GET", token = owner, body } = {}) => fetch(`${origin}/v1/projects/${projectId}/slack-webhook${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  assert.equal((await request("", { method: "PUT", token: other, body: { url: "https://hooks.slack.com/services/T/B/secret" } })).status, 404);
  assert.equal((await request("", { method: "PUT", body: { url: "http://hooks.slack.com/services/T/B/secret" } })).status, 400);
  const saved = await request("", { method: "PUT", body: { url: "https://hooks.slack.com/services/T/B/secret" } });
  assert.deepEqual(await saved.json(), { configured: true });
  assert.equal(db.encrypted.includes("secret"), false);
  const status = await request("");
  assert.deepEqual(await status.json(), { configured: true });

  const tested = await request("/test", { method: "POST", body: {} });
  assert.deepEqual(await tested.json(), { success: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.redirect, "error");
  assert.match(JSON.parse(calls[0].options.body).text, /&lt;Billing &amp; API&gt;/);
  assert.equal((await request("/test", { method: "POST", token: other, body: {} })).status, 404);
  assert.equal((await request("/test", { method: "POST", body: {} })).status, 200);
  assert.equal((await request("/test", { method: "POST", body: {} })).status, 200);
  const rateLimited = await request("/test", { method: "POST", body: {} });
  assert.equal(rateLimited.status, 429);
  assert.ok(Number(rateLimited.headers.get("Retry-After")) > 0);
  assert.equal(calls.length, 3);

  assert.deepEqual(await (await request("", { method: "DELETE" })).json(), { configured: false });
  assert.deepEqual(await (await request("")).json(), { configured: false });
});

test("Slack settings report disabled when encryption key is unavailable", async (t) => {
  const server = createMonitorApp({ db: createFakeDb(), tokenSecret, webhookCipher: null }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/projects/${projectId}/slack-webhook`, {
    headers: { Authorization: `Bearer ${createAccessToken("1", tokenSecret)}` },
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "slack_settings_unavailable" });
});
