# ApiTrace

Track Express API traffic, latency, and alerts in one dashboard. [Open the live dashboard](https://apitrace.vercel.app) · [Install `apitrace-sdk` from npm](https://www.npmjs.com/package/apitrace-sdk)

[![CI](https://github.com/shashwatsinha1/apitrace/actions/workflows/ci.yml/badge.svg)](https://github.com/shashwatsinha1/apitrace/actions/workflows/ci.yml)

## Screenshots

### Why is it slow?
![Why is it slow](docs/why-slow.png)

### Overview
![Overview](docs/overview.png)

### Requests
![Requests](docs/requests.png)

## Used on a real app

- I added `apitrace-sdk` to [BrainBlitz](https://github.com/shashwatsinha1/BrainBlitz-AI-Quiz-App), my Express + Gemini API quiz app, deployed at [brainblitz-xmw9.onrender.com](https://brainblitz-xmw9.onrender.com). The traffic was my own testing.
- The dashboard showed a 39% error rate (15 of 38 requests in the last hour).
- Live Logs showed `/api/leaderboard` returning 503.
- Cause: Firebase environment variables were not set on Render.
- After adding them, leaderboard reads returned 200 and writes 201, and no new errors appeared in that window (still 15 errors after 56 requests).
- `POST /api/generate-quiz` was the slowest endpoint.

## Features

- Request counts, errors, and per-endpoint p50, p95, and p99 latency.
- “Why is it slow?” compares endpoint p95 latency and error rates across adjacent time windows.
- Whole-project and per-endpoint alert rules for error rate and p95 latency.
- Optional per-project Slack incoming webhooks for firing and resolved alerts.
- Deploy markers on the dashboard chart, recorded with a project API key.
- Request explorer, endpoint filters, and project-scoped API keys.
- Uptime monitors with checks every 1, 5, or 15 minutes, up to 5 monitors per project, and 24-hour, 7-day, and 30-day uptime history.
- Optional project Slack notifications when a monitor goes down or recovers. A monitor is marked down after 2 consecutive failed checks.
- Uptime checks accept public HTTP(S) addresses only; private and internal addresses and custom ports are blocked. Redirects are not followed.

## Architecture

```mermaid
flowchart LR
  App[Your Express app] --> SDK[ApiTrace SDK]
  SDK --> Ingest[Ingest API]
  Ingest --> DB[(PostgreSQL)]
  DB --> Dashboard[ApiTrace dashboard]
  DB --> Evaluator[Alert evaluator]
  Evaluator --> Slack[Project Slack webhook]
```

The dashboard is hosted at Vercel and the backend API at Render. The SDK sends request logs to the hosted backend by default.

## SDK quick start

Install `apitrace-sdk` 1.1.0 and add the middleware after creating your Express app. Create a project and API key in the dashboard, then keep the key in your app's environment.

```bash
npm install apitrace-sdk
```

```js
import express from 'express'
import { apiTracker } from 'apitrace-sdk'

const app = express()

app.use(apiTracker({
  apiKey: process.env.APITRACE_API_KEY,
  trackerUrl: 'https://apitrace-api-f9lq.onrender.com',
  batchSize: 50,
  flushIntervalMs: 5000,
}))

app.get('/users/:id', (req, res) => res.json({ id: req.params.id }))
app.listen(3000)
```

See [sdk/README.md](sdk/README.md) for all options, data collected, and delivery behavior.

The SDK retries transient delivery failures with jittered backoff. For HTTP 429 responses, it retries after `Retry-After` when the wait fits within its retry window; longer waits, such as the daily quota reset, cause the batch to be dropped. Call `middleware.stats()` to read the sent, dropped, and queued log counts since the tracker was created.

## Record a deploy

After a successful deployment, send a marker with the project API key. Keep the key only in your CI provider's secret store; do not commit it or put it in the command itself.

```bash
curl --fail-with-body --silent --show-error \
  https://apitrace-api-f9lq.onrender.com/v1/deploys \
  -H "Authorization: Bearer $APITRACE_DEPLOY_KEY" \
  -H "Content-Type: application/json" \
  --data '{"version":"DEPLOY_VERSION","note":"production"}'
```

## Alerts and Slack

Alert rules check error rate or p95 latency once per minute. A rule can cover the whole project or one method and route already present in that project's logs. The whole project is the default. History and Slack messages identify an endpoint-scoped rule by method and route.

Each project has its own optional Slack webhook. Only the project owner can set, test, or remove it. Slack receives one message when a rule starts firing and one when it resolves. Webhook URLs must be HTTPS Slack incoming webhook URLs on `hooks.slack.com`; the full URL is not returned by the API. The server encrypts saved URLs with AES-256-GCM using `WEBHOOK_ENCRYPTION_KEY`, a base64-encoded 32-byte key. If the key is absent or invalid, Slack settings and delivery are disabled while the server still starts. There is no key rotation tooling: if the key changes, project owners must enter their webhooks again.

## Security and limits

Dashboard routes require authentication and are scoped to the signed-in user's projects. Browser sessions use an HttpOnly, Secure, SameSite=Lax cookie and state-changing cookie requests require a CSRF token. Signup and login check the request Origin. Ingest uses a project API key as a bearer token; plaintext keys are returned when created or rotated. The SDK records the method, Express route pattern, status, duration, timestamp, and client IP when available. It does not collect request bodies, headers, or query strings. Set `maskIp: true` in the SDK to mask the address before sending it.

Limits are defined in `lib/limits.js`:

| Resource | Limit |
| --- | --- |
| Signup attempts | 5 per normalized email per 15 minutes |
| Login attempts | 10 per email per 15 minutes; successful login clears that email's failed-login bucket |
| Authenticated dashboard requests | 300 per user per 5 minutes, held in the server's in-memory rate-limit store |
| Ingest requests | 600 per project API key per minute |
| Logs in one ingest request | 500 |
| Ingested logs | 5,000 per project per UTC day |
| Projects | 5 per user |
| Active API keys | 5 per project |
| Enabled alert rules | 10 per project |
| Slack webhook test posts | 3 per user and project per 5 minutes |

The account and ingest request buckets use PostgreSQL. Signup has no IP limit. Existing projects, keys, and enabled rules over their caps keep working; the caps block new creation. The daily log quota responds with HTTP 429 and `Retry-After` until the next UTC day. The authenticated dashboard request limiter uses the default in-memory store, so its counters reset on a server restart.

`GET /health` is a database-free liveness check. `GET /health/ready` checks PostgreSQL and caches the result briefly. Structured server logs use an allowlist of operational fields.

## Local setup

Use Node.js 18 or later and PostgreSQL. Copy `.env.example` to `.env` and configure these variables:

- `DATABASE_URL` — PostgreSQL connection string.
- `AUTH_TOKEN_SECRET` — authentication and rate-limit hashing secret; at least 32 bytes.
- `FRONTEND_ORIGINS` — allowed frontend origins; required in production.
- `WEBHOOK_ENCRYPTION_KEY` — optional base64 32-byte key for project Slack webhooks.
- `PORT` and `HOST` — optional backend bind settings.
- `PROJECT_API_KEY` — used by the sample `index.js` app.
- `APITRACE_API_KEY` — example name for the project key in your monitored app.

Install dependencies and apply the SQL files in `migrations/` in filename order:

```bash
npm ci
npm run db:migrate
npm run start:server
```

In another terminal, install frontend dependencies and start Vite:

```bash
cd frontend
npm ci
npm run dev
```

The local frontend proxies `/v1` to the backend on port 4000. For backend tests, point `.env` at a local test database that has the migrations applied; `npm test` includes a database-backed integration test. The CI workflow provisions PostgreSQL, applies migrations, and runs backend and frontend checks.

## Known limitations

- The free [Render web service can spin down while idle](https://render.com/docs/free). A request starts it again, so the first response can be delayed; SDK log batches can be dropped if their retry window expires before delivery.
- The alert evaluator runs in the backend process, so alert checks pause while that service sleeps.
- The authenticated dashboard request limiter uses an in-memory store and resets when the server restarts.
- Uptime checks run from one location in the backend process and pause while the service sleeps.
- Password reset is not implemented yet.
