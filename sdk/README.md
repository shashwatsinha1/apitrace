# apitrace-sdk

Express middleware that records request performance and sends batches to ApiTrace.

## Install

```bash
npm install apitrace-sdk
```

## Quick start

Create a project in the [ApiTrace dashboard](https://apitrace.vercel.app), create a project API key, and keep the key in an environment variable.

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

The hosted backend URL shown above is the default; `trackerUrl` can point to a local or other compatible backend.

## Serverless delivery (Vercel)

On a Vercel function, pass Vercel's `waitUntil` hook to the SDK. The SDK registers its delivery promise synchronously as each request enters the middleware. The promise waits for the response to finish or close, then waits for queued and already-running ingest batches. Each ingest attempt has a 3-second timeout, and the serverless delivery window is bounded to 5 seconds. Delivery failures do not delay the response or throw into the application.

Install Vercel's helper only when deploying to Vercel:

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
app.listen(3000)
```

The `waitUntil` option is optional and adds no dependency for long-running Node servers. Vercel delivery requires `apitrace-sdk` 1.2.0 or later. Long-running Node servers can continue using the default behavior without installing `@vercel/functions`.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `apiKey` | Required | Project API key sent as a bearer token. |
| `trackerUrl` | `https://apitrace-api-f9lq.onrender.com` | Ingest server base URL. Trailing slashes are removed. |
| `batchSize` | `50` | Queue size that starts a flush. Must be an integer from 1 to 500. |
| `flushIntervalMs` | `5000` | Interval, in milliseconds, for flushing a partial batch. Must be a positive integer. |
| `ignorePaths` | `[]` | Paths and their subpaths to skip. Each path must start with `/`. |
| `maskIp` | `false` | Masks the last IPv4 octet or last four IPv6 groups before sending. |
| `enabled` | `true` | Set to `false` to disable collection. |
| `waitUntil` | `undefined` | Optional serverless host hook that keeps background delivery alive after a response ends. |

The SDK also limits a serialized payload to 240 KiB and keeps at most 1,000 queued request logs. If the queue is full, it drops the oldest log.

## What the SDK records

For each finished Express request, the SDK records the HTTP method, Express route pattern, response status, elapsed milliseconds, timestamp, and client IP when available. `maskIp: true` masks the IP before it is sent. Request bodies, headers, and query strings are not collected.

The middleware calls `next()` synchronously and sends batches in the background. Network failures, request timeouts, and server errors are retried with jittered backoff within a 90-second retry window on long-running Node servers. With `waitUntil`, delivery is bounded to 5 seconds so a serverless function is not kept alive through the normal retry window. HTTP 429 is retried after `Retry-After` when that fits in the window; otherwise (for example, a daily quota) the batch is dropped quietly. Other client errors are not retried. The queue can also drop old logs when it reaches its limit.

## Delivery stats

`stats()` returns `{ sent, dropped, queued }` for the current process. Logs in a batch that is being sent are in none of the three.

```js
const tracker = apiTracker({ apiKey: process.env.APITRACE_API_KEY })
app.use(tracker)
console.log(tracker.stats())
```

## Shutdown

The returned middleware exposes `flush()` and `shutdown()` for best-effort delivery. `shutdown()` stops the timer and makes a bounded flush attempt. The SDK also registers bounded flush attempts for `beforeExit` and `SIGTERM` when enabled.

The hosted [free Render web service can spin down while idle](https://render.com/docs/free). A request starts it again, so delivery can take longer; logs are dropped if the SDK's retry window expires or its queue limit is reached.
