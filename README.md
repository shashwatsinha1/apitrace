# ApiTrace

ApiTrace is an API monitoring dashboard and Express SDK. The dashboard is live at [apitrace.vercel.app](https://apitrace.vercel.app); its backend runs separately on Render. The SDK is the `apitrace-sdk` workspace in this repository and is published independently.


## Screenshots

### Why is it slow?
![Why is it slow](docs/why-slow.png)

### Overview
![Overview](docs/overview.png)

### Requests
![Requests](docs/requests.png)
## Run locally

Use Node.js 20 or later and PostgreSQL. Copy `.env.example` to `.env`, set `DATABASE_URL` and a random `AUTH_TOKEN_SECRET` of at least 32 bytes, then run:

```bash
npm ci
npm run db:migrate
npm run start:server
```

The backend listens on port 4000 locally. In another terminal, run `npm run dev` from `frontend/`; Vite proxies `/v1` to the local backend. The Vercel deployment uses the same-origin rewrite in `frontend/vercel.json`. Set `FRONTEND_ORIGINS` on Render to the Vercel origin or origins.

## Slack alerts

Each project can optionally send alert notifications to its own Slack incoming webhook. Configure, test, or remove a project's webhook from that project's details. Only its owner can manage the setting. Messages are sent when an alert starts firing and when it resolves, and include the project name.

Alert rules can watch the whole project or one method and route from that project's logged endpoints. Whole-project rules remain the default. Endpoint-scoped history and Slack messages include the method and route.

Set `WEBHOOK_ENCRYPTION_KEY` on the server to a base64 encoded, randomly generated 32-byte key before configuring Slack webhooks. For example, generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. If the key is missing or invalid, the server still starts, but Slack settings and delivery are disabled. Webhooks are encrypted with AES-256-GCM and bound to their project ID. There is no key rotation tooling; if the key changes, users must re-enter their project webhooks. The server accepts only HTTPS Slack incoming webhook URLs on `hooks.slack.com`.

## Authentication and limits

Dashboard login uses an HttpOnly, Secure, SameSite=Lax cookie. The frontend keeps a CSRF token in memory and sends it on state-changing requests. Login and signup also check the request Origin. The ingest endpoint is separate and uses only a project API key.

Limits are defined in `lib/limits.js`. Signup allows 5 attempts per normalized email per 15 minutes, login allows 10 per email per 15 minutes, and ingest allows 600 requests per project API key per minute. Projects are capped at 5 per user, active API keys at 5 per project, enabled alert rules at 10 per project, and ingested request logs at 5,000 per project per UTC day. Existing resources over a cap remain usable; the cap blocks additional creation. A daily ingest quota response is HTTP 429 with `Retry-After` set to the next UTC day. A successful login clears that account's failed-login bucket. Signup does not use an IP limit because this deployment does not currently establish a verified trusted proxy chain to the Render origin.

`GET /health` is a database-independent liveness check. `GET /health/ready` checks PostgreSQL and caches the result briefly to avoid probing the database on every monitor request. Operational logs are structured JSON and use an allowlist of safe fields.

## SDK

Install the SDK with `npm install apitrace-sdk`. See [sdk/README.md](sdk/README.md) for the SDK options and Express setup. The SDK package has no runtime dependencies; the server dependencies remain in the root workspace for the backend.

## Verification

```bash
npm test
npm run verify:migrations
npm run verify:ingest
```

The database-backed tests and verification scripts use the local or configured PostgreSQL database and clean up their temporary users and request logs.
