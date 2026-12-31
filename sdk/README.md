# apitrace-sdk

Express middleware that records request performance and sends batches to ApiTrace.

## Install

```bash
npm install apitrace-sdk
```

## Use

Create a project API key in ApiTrace, then keep it in an environment variable:

```js
import express from 'express'
import { apiTracker } from 'apitrace-sdk'

const app = express()
app.use(apiTracker({ apiKey: process.env.APITRACE_API_KEY }))

app.get('/users/:id', (req, res) => res.json({ id: req.params.id }))
app.listen(3000)
```

By default the SDK sends data to `https://apitrace-api-f9lq.onrender.com`. Set `trackerUrl` to override it, for example `http://127.0.0.1:4000` for a local backend.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `apiKey` | Required | Project API key. |
| `trackerUrl` | ApiTrace Render API | Ingest server base URL. |
| `batchSize` | `50` | Number of records that starts a flush (maximum `500`; payloads stay below 256 KB). |
| `flushIntervalMs` | `5000` | Maximum time before a partial batch is flushed. |
| `ignorePaths` | `[]` | Paths, including subpaths, to skip. |
| `maskIp` | `false` | Zeroes the last IPv4 octet or last four IPv6 groups. |
| `enabled` | `true` | Set to `false` to disable collection. |

The middleware also exposes `flush()` and `shutdown()` for best-effort delivery when managing application shutdown.

Delivery retries network errors, request timeouts, and server errors with backoff for up to about 90 seconds. Client errors such as HTTP 400 and 401 are not retried. Retries run in the background and do not delay the host application's requests; shutdown keeps its bounded best-effort flush.

## Data collected

For each request, the SDK records the HTTP method, Express route pattern, response status, elapsed milliseconds, timestamp, and client IP when available. `maskIp: true` masks the address before sending. It does not read or send request bodies, headers, or query strings.

The free backend may sleep while idle. During wake-up, early requests can be delayed or lost.
