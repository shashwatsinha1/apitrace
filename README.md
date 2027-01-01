# ApiTrace

ApiTrace collects performance metadata from Express requests and presents it in a project dashboard. It helps developers inspect traffic, find slow or failing endpoints, track deploys, configure alerts, and monitor public HTTP(S) endpoints.

[Open the live dashboard](https://apitrace.vercel.app) · [View `apitrace-sdk` on npm](https://www.npmjs.com/package/apitrace-sdk)

[![CI](https://github.com/shashwatsinha1/apitrace/actions/workflows/ci.yml/badge.svg)](https://github.com/shashwatsinha1/apitrace/actions/workflows/ci.yml)

## Screenshots

### Overview
![Overview](docs/overview.png)

### Requests
![Requests](docs/requests.png)

### Why is it slow?
![Why is it slow](docs/why-slow.png)

## Used on a real app

ApiTrace was added to [BrainBlitz](https://github.com/shashwatsinha1/BrainBlitz-AI-Quiz-App), an Express quiz app that uses Gemini and Firebase. Its current server registers `apiTracker` before its routes and uses Vercel `waitUntil` when available.

The following findings are from an earlier dashboard test of BrainBlitz, not a statement about its current traffic: the overview showed 15 errors out of 38 requests (39%) in the selected hour; `GET /api/leaderboard` returned 503; and `POST /api/generate-quiz` was the slowest endpoint in that view. The leaderboard route returns 503 when Firebase is not configured. After Firebase environment variables were added in that test, leaderboard reads returned 200 and writes returned 201; the later 56-request view still showed the same 15 earlier errors.

## Features

- Project overview with request counts, errors, latency percentiles, and a selectable time range.
- Request explorer with method, route, and status filters.
- “Why is it slow?” compares endpoint p95 latency and error rates across adjacent time windows.
- Alert rules for error rate or p95 latency, covering a project or a selected endpoint. Optional project Slack notifications are sent when an alert fires or resolves.
- Deploy markers recorded with a project API key and shown with dashboard traffic.
- Uptime monitors for public HTTP(S) endpoints, with 1, 5, or 15 minute intervals and uptime history.
- Project-scoped API keys and a setup panel with an integration example and connection check.

## Tech stack

- **API and workers:** Node.js, Express 5, and PostgreSQL (`pg`).
- **Dashboard:** React 19, TypeScript, React Router, Vite, and Tailwind CSS.
- **Express instrumentation:** `apitrace-sdk`, written in TypeScript and built as ESM and CommonJS packages.
- **Hosting:** the dashboard is at Vercel and the hosted API is at Render.

## Architecture

```mermaid
flowchart LR
  App[Your Express app] --> SDK[apitrace-sdk middleware]
  SDK -->|POST /v1/ingest| API[ApiTrace API]
  API --> DB[(PostgreSQL)]
  Browser[Dashboard in browser] -->|Authenticated project API| API
  DB --> Overview[Project overview, requests, endpoints]
  DB --> Alerts[Alert evaluator]
  Alerts -->|Optional notifications| Slack[Project Slack webhook]
  DB --> Uptime[Uptime worker]
    Uptime -->|"HTTP(S) checks"| Public[Public endpoints]
  DB --> Deploys[Deploy markers]
```

The SDK sends request metadata to the API. The dashboard reads project data from the API, while the API and its workers use PostgreSQL for request logs, project settings, alerts, and monitor history.

## Add the Express SDK

Create a project and API key in the [dashboard](https://apitrace.vercel.app), then store the key in your host's environment variables as `APITRACE_API_KEY`. Install version 1.2.0:

```bash
npm install apitrace-sdk@1.2.0
```

Register the tracker before your API routes so it can observe them:

```js
import express from 'express'
import { apiTracker } from 'apitrace-sdk'

const app = express()

app.use(apiTracker({
  apiKey: process.env.APITRACE_API_KEY,
  trackerUrl: 'https://apitrace-api-f9lq.onrender.com',
}))

app.get('/users/:id', (req, res) => res.json({ id: req.params.id }))
app.listen(3000)
```

### Vercel serverless delivery

On Vercel, pass its `waitUntil` hook so the SDK can finish delivery after the response ends. The optional Vercel package is only needed when using this hook:

```bash
npm install @vercel/functions
```

```js
import express from 'express'
import { waitUntil } from '@vercel/functions'
import { apiTracker } from 'apitrace-sdk'

const app = express()

app.use(apiTracker({
  apiKey: process.env.APITRACE_API_KEY,
  trackerUrl: 'https://apitrace-api-f9lq.onrender.com',
  waitUntil,
}))

app.get('/users/:id', (req, res) => res.json({ id: req.params.id }))
```

The SDK calls `waitUntil` synchronously as the request enters the middleware. Its promise waits until the response finishes or closes, then waits for queued batches and batches already in flight. Each ingest attempt has a 3-second timeout and serverless delivery is bounded to 5 seconds. The middleware calls `next()` synchronously; delivery failures do not throw into the app response. On long-running Node servers, omit `waitUntil`; no Vercel package is needed.

In normal Node mode, the SDK retries network failures and server errors with jittered backoff within a 90-second retry window. HTTP 429 responses are retried after `Retry-After` if that delay fits in the remaining retry window; otherwise the batch is dropped. Other client errors are dropped without retry. The in-memory queue holds up to 1,000 request logs and drops the oldest log when full. `middleware.stats()` returns `{ sent, dropped, queued }` for the current process; a batch currently being sent is not counted in those fields. See [`sdk/README.md`](sdk/README.md) for options and delivery details.

## Record a deploy

After a successful deployment, send a marker with the project API key. Keep the key in your CI provider's secret store and pass it through the environment; do not put the key value in the command or commit it.

```bash
curl --fail-with-body --silent --show-error \
  https://apitrace-api-f9lq.onrender.com/v1/deploys \
  -H "Authorization: Bearer $APITRACE_DEPLOY_KEY" \
  -H "Content-Type: application/json" \
  --data '{"version":"DEPLOY_VERSION","note":"production"}'
```

`version` and `note` are metadata, not secrets. The endpoint accepts deploy markers authenticated with a project API key.

## Alerts and Slack

Alert rules evaluate error rate or p95 latency over a configured window and can cover a whole project or a method and route already present in its request logs. Rules support a minimum request count and are evaluated by the API's alert worker once per minute. A project can configure an optional Slack incoming webhook; ApiTrace sends a notification when a rule starts firing and when it resolves. Slack webhook test posts are rate limited.

Only the project owner can set, test, or remove a project's webhook. Only HTTPS incoming webhook URLs on `hooks.slack.com` are accepted. Saved URLs are encrypted with AES-256-GCM using `WEBHOOK_ENCRYPTION_KEY`, which must decode from base64 to 32 bytes. If that setting is missing or invalid, Slack webhook settings and delivery are unavailable while the API can still start. The API returns only whether a webhook is configured, not its full URL. Slack webhook notifications are sent without delaying alert evaluation. There is no webhook encryption-key rotation tool; after changing the key, project owners need to enter their webhook URLs again.

## Security and limits

Dashboard API routes require authentication and are scoped to the signed-in user's projects. Authentication accepts bearer tokens or a session cookie; the browser session cookie is HttpOnly, Secure, and SameSite=Lax. Signup and login validate the request Origin. State-changing requests authenticated by cookie also require an allowed Origin and a CSRF token. Ingest and deploy markers use project API keys as bearer tokens; key values are shown when a key is created or rotated. The SDK records method, Express route pattern, status, duration, timestamp, and client IP when available; it does not collect request bodies, headers, or query strings. Set `maskIp: true` to mask the address before sending it.

Current limits are defined in [`lib/limits.js`](lib/limits.js) and the SDK source:

| Resource | Limit |
| --- | --- |
| Signup attempts | 5 per normalized email per 15 minutes |
| Login attempts | 10 per email per 15 minutes; a successful login clears that email's failed-login bucket |
| Authenticated dashboard requests | 300 per user per 5 minutes; the default limiter is in memory |
| Ingest requests | 600 per project API key per minute |
| Logs in one ingest request | 500 |
| Ingested logs | 5,000 per project per UTC day |
| Projects | 5 per user |
| Active API keys | 5 per project |
| Enabled alert rules | 10 per project |
| Slack webhook test posts | 3 per user and project per 5 minutes |
| Deploy marker requests | 30 per project API key per minute |
| Deploy markers | 50 per project per UTC day |
| Uptime monitors | 5 per project |

Signup, login, ingest, deploy marker, and Slack test rate-limit buckets use PostgreSQL. Signup is limited by normalized email, not IP. The authenticated dashboard request limiter uses the default in-memory store, so its counters reset on restart and are not shared across API instances. Existing projects, keys, and enabled rules above creation caps continue to work; the caps block new creation. The daily ingest quota responds with HTTP 429 and `Retry-After` until the next UTC day. Request logs older than 60 days are removed by the retention worker.

`GET /health` is a database-free liveness check. `GET /health/ready` checks PostgreSQL and caches the result for 2 seconds. Structured server logs emit JSON records with an allowlist of operational fields, rather than request contents or credentials.

## Local setup

Requirements: Node.js 18 or later and PostgreSQL.

1. Clone the repository and install the root dependencies:

   ```bash
   npm ci
   ```

2. Copy `.env.example` to `.env` and configure the variables you need:

   - `DATABASE_URL`: PostgreSQL connection string.
   - `AUTH_TOKEN_SECRET`: authentication and rate-limit hashing secret; use at least 32 random bytes.
   - `FRONTEND_ORIGINS`: comma-separated allowed frontend origins; required in production.
   - `WEBHOOK_ENCRYPTION_KEY`: optional base64-encoded 32-byte key for saved project Slack webhooks.
   - `PORT` and `HOST`: optional API bind settings.
   - `PROJECT_API_KEY`: used by the repository's sample monitored app (`index.js`).
   - `APITRACE_API_KEY`: the environment variable name used by an app instrumented with `apitrace-sdk`.

3. Apply the migrations and start the API:

   ```bash
   npm run db:migrate
   npm run start:server
   ```

   The API listens on port 4000 by default. `PORT` and `HOST` can override the bind settings. Its root endpoint returns a JSON status response and `/health` provides a liveness check.

4. In a second terminal, install and start the dashboard:

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

   Open the Vite URL shown in the terminal. The frontend proxies `/v1` requests to the local API on port 4000.

Backend tests use the database configured in `.env`; apply migrations to the test database first. Run the backend checks with `npm test`. Run dashboard tests and build from `frontend` with `npm test` and `npm run build`. GitHub Actions provisions PostgreSQL, applies migrations (including a repeatability check), runs backend tests and build, then runs frontend lint, tests, and build.

## Data collected

The SDK records the HTTP method, Express route pattern, response status, elapsed time, timestamp, and client IP when available. It does not collect request bodies, headers, or query strings. Set `maskIp: true` to mask the address before sending it. The SDK batches requests and retries transient delivery failures; see the [SDK README](sdk/README.md) for queue limits, retry behavior, and options.

## Operational notes

- Ingest uses a project API key as a bearer token. Keep it in an environment variable and do not commit it.
- Uptime checks only accept public HTTP(S) addresses; private/internal addresses and custom ports are blocked, and redirects are not followed.
- Alert evaluation and uptime checks run in the API process and pause while that service is stopped or asleep.
- The free Render web service can spin down while idle, which can delay the first request after inactivity.

## Limitations

- The free [Render web service can spin down while idle](https://render.com/docs/free). The first request after inactivity can be delayed, and SDK batches can be dropped if the long-running Node retry window expires before delivery.
- Alert evaluation, uptime checks, and request-log retention run in the API process. They pause while that service is stopped or asleep.
- The authenticated dashboard request limiter is in memory and resets when the API restarts; separate API instances do not share its counters.
- Uptime checks run from the API's hosting location, accept only public HTTP(S) addresses, reject custom ports, and do not follow redirects. A monitor is marked down after 2 consecutive failed checks.
- Password reset is not implemented.
