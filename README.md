# api-monitor-sdk

A small Express middleware that records request method, matched route pattern, status, duration, timestamp, and client IP. It batches records and sends them to an ApiDeck-compatible ingest endpoint without waiting in the request path.

## Install

The package is prepared for npm distribution but has not been published. After publishing, install it with:

```bash
npm install api-monitor-sdk
```

For local development in this repository:

```bash
npm install
npm run build
```

Node.js 18 or later is required for the built-in `fetch` API.

## Express setup

```js
import express from "express";
import { apiTracker } from "api-monitor-sdk";

const app = express();

app.use(apiTracker({
  apiKey: process.env.MONITOR_API_KEY,
  trackerUrl: "http://127.0.0.1:4000",
}));

app.get("/users/:id", (req, res) => res.json({ id: req.params.id }));
app.listen(3000);
```

The middleware records Express route patterns such as `/users/:id`. Requests that did not match a route are recorded as `unmatched`. It does not read request bodies, headers, or query strings. IP recording is enabled; set `maskIp: true` to zero the final IPv4 octet or final four IPv6 groups.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `apiKey` | required | Bearer key accepted by the ingest API. |
| `trackerUrl` | `http://127.0.0.1:4000` | Base URL for the monitoring backend. |
| `batchSize` | `50` | Flush as soon as this many records are queued; valid range is 1 to 1000. |
| `flushIntervalMs` | `5000` | Periodic flush interval in milliseconds. |
| `ignorePaths` | `[]` | Exact paths and their subpaths to skip, for example `['/health']`. |
| `maskIp` | `false` | Mask the client IP before sending it. |
| `enabled` | `true` | Disable instrumentation and network activity when false. |

The queue is capped at 1000 records and drops the oldest record when full. A batch gets three total attempts with a 3-second timeout per request and exponential backoff between attempts. If all attempts fail, that batch is dropped and the failure is logged. Request handling never waits for the ingest request.

The SDK makes a bounded best-effort flush on `SIGTERM` and `beforeExit`. The interval is unreferenced, so it cannot keep the host process alive. You can also call `middleware.flush()` or `middleware.shutdown()` explicitly.

## CommonJS

```js
const { apiTracker } = require("api-monitor-sdk");
```

## Local backend commands

```bash
npm run db:migrate
npm run start:server
npm run start:app
```

In another terminal, call `http://localhost:3000/users/123`. The app batches that request and posts it to the backend ingest endpoint.

## Build and tests

```bash
npm run build
npm test
npm run verify:ingest
```

The build emits ESM, CommonJS, and TypeScript declarations into `dist/`.
