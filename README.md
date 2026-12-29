# API Monitor

An Express monitoring SDK and PostgreSQL backend. The SDK batches request metrics and sends them to a project-scoped ingest endpoint. The backend supports user accounts, isolated projects, short-lived access tokens, and project API keys.

## Requirements and local configuration

Use Node.js 20 or later for the repository scripts and PostgreSQL for the backend. The SDK itself uses built-in `fetch` and supports Node.js 18 or later.

Copy `.env.example` to `.env`, then set:

```env
DATABASE_URL=postgres://user:password@localhost:5432/api_monitor
AUTH_TOKEN_SECRET=<at-least-32-random-bytes>
PROJECT_API_KEY=<one-time-project-key-for-the-demo-app>
```

Generate a token secret with:

```bash
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

`PROJECT_API_KEY` is for the demo Express app only. Create a project key through the API and save the returned value in your local `.env`. `.env` is ignored by Git. The backend no longer accepts `MONITOR_API_KEY`.

## Database setup

Apply the additive migrations. They retain existing request logs; historical rows keep a null `project_id`.

```bash
npm install
npm run db:migrate
npm run verify:migrations
```

## Start locally

Run the backend and demo app in separate terminals:

```bash
npm run start:server
```

```bash
npm run start:app
```

The demo app listens on port 3000 and sends metrics to the backend on port 4000. It requires `PROJECT_API_KEY` in `.env`.

## Authentication and project setup

Passwords are validated and hashed with bcrypt before storage. Login returns a signed HS256 bearer token with a 15-minute lifetime. The signing secret comes from `AUTH_TOKEN_SECRET`. Login attempts are rate limited by client IP in each backend process.

Register:

```bash
curl -X POST http://127.0.0.1:4000/v1/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada","email":"ada@example.com","password":"correct horse battery staple"}'
```

Login and retain the returned `access_token` in your shell or application:

```bash
curl -X POST http://127.0.0.1:4000/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"ada@example.com","password":"correct horse battery staple"}'
```

Send it as `Authorization: Bearer <token>` to protected endpoints. Passwords must contain at least 12 characters and at most 72 UTF-8 bytes.

```bash
curl -X POST http://127.0.0.1:4000/v1/projects \
  -H "Authorization: Bearer <access-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"Production API"}'
```

Use the returned project ID to create a project key:

```bash
curl -X POST http://127.0.0.1:4000/v1/projects/<project-id>/keys \
  -H "Authorization: Bearer <access-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"Production SDK"}'
```

The response contains `api_key` once and is marked `Cache-Control: no-store`. Store it securely. Key listings return metadata and a visible prefix only.

## API endpoints

| Method | Endpoint | Access |
| --- | --- | --- |
| `POST` | `/v1/auth/signup` | Public |
| `POST` | `/v1/auth/login` | Public, rate limited |
| `GET` | `/v1/auth/me` | Bearer access token |
| `POST` | `/v1/projects` | Bearer access token |
| `GET` | `/v1/projects` | Bearer access token, caller’s projects only |
| `GET` | `/v1/projects/:id` | Owner only |
| `PATCH` | `/v1/projects/:id` | Owner only |
| `DELETE` | `/v1/projects/:id` | Owner only |
| `POST` | `/v1/projects/:id/keys` | Owner only; full key returned once |
| `GET` | `/v1/projects/:id/keys` | Owner only; metadata only |
| `POST` | `/v1/projects/:id/keys/:keyId/rotate` | Owner only; revokes old key and returns new key once |
| `DELETE` | `/v1/projects/:id/keys/:keyId` | Owner only; revokes key |
| `GET` | `/v1/projects/:id/stats` | Owner only, project-filtered |
| `GET` | `/stats?project_id=:id` | Authenticated compatibility route, project-filtered |
| `POST` | `/v1/ingest` | Project API key |

## API key and ingest security

Project keys have the form `ad_live_<12-hex-prefix>_<random-secret>`. The backend looks up the non-secret prefix, hashes the full high-entropy key with SHA-256, and compares the resulting 32-byte digest with `timingSafeEqual`. PostgreSQL stores only the digest, never the full key. A revoked key is rejected, and rotation revokes the previous key in the same transaction that creates its replacement. Use HTTPS for non-local deployments and do not put bearer tokens or project keys in URLs or logs.

The ingest API derives `project_id` from the authenticated key. Any `project_id` in a submitted log is ignored. Batch size remains capped at 500 records, the JSON request body remains capped at 256 KB, and existing field validation and IP masking are preserved.

Project queries always include the authenticated user ID. A project deletion cascades its API keys and sets matching request-log `project_id` values to null, preserving historical logs without assigning them elsewhere.

## SDK integration

```js
import express from "express";
import { apiTracker } from "api-monitor-sdk";

const app = express();
app.use(apiTracker({
  apiKey: process.env.PROJECT_API_KEY,
  trackerUrl: "http://127.0.0.1:4000",
  maskIp: true,
}));
```

The SDK retains its bounded queue, immediate and periodic batching, retries, timeouts, route-pattern capture, and best-effort shutdown flush. It does not read request bodies, headers, or query strings.

## Rotate or revoke a key

Rotate:

```bash
curl -X POST http://127.0.0.1:4000/v1/projects/<project-id>/keys/<key-id>/rotate \
  -H "Authorization: Bearer <access-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"Production SDK rotated"}'
```

Revoke:

```bash
curl -X DELETE http://127.0.0.1:4000/v1/projects/<project-id>/keys/<key-id> \
  -H "Authorization: Bearer <access-token>"
```

Update the SDK’s `PROJECT_API_KEY` after rotation. The old key stops working immediately.

## Verification

```bash
npm test
npm run verify:migrations
npm run verify:ingest
```

The Phase 4 integration test uses the PostgreSQL database configured in `.env` and removes its temporary users and request logs afterward. `verify:ingest` creates a temporary user, project, and key, exercises the SDK through PostgreSQL, then cleans up its data.

The SDK package is not published to npm. No dashboard or deployment configuration is included in this phase.
