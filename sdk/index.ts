export interface ApiTrackerOptions {
  apiKey: string;
  trackerUrl?: string;
  batchSize?: number;
  flushIntervalMs?: number;
  ignorePaths?: string[];
  maskIp?: boolean;
  enabled?: boolean;
  /** Optional serverless host hook, such as waitUntil from @vercel/functions. */
  waitUntil?: (promise: Promise<unknown>) => void;
}

export interface RequestLog {
  method: string;
  route: string;
  status: number;
  ms: number;
  at: string;
  ip?: string;
}

export interface ApiTrackerRequest {
  path: string;
  method: string;
  route?: { path?: string | string[] };
  baseUrl?: string;
  ip?: string;
  socket?: { remoteAddress?: string };
}

export interface ApiTrackerResponse {
  statusCode: number;
  once(event: "finish" | "close", listener: () => void): unknown;
}

export interface ApiTrackerStats {
  sent: number;
  dropped: number;
  queued: number;
}

export type ApiTrackerMiddleware = ((
  req: ApiTrackerRequest,
  res: ApiTrackerResponse,
  next: () => void,
) => void) & {
  /** Best-effort flush of the current queue. */
  flush(): Promise<void>;
  /** Stop the timer and make a bounded best-effort attempt to send queued logs. */
  shutdown(): Promise<void>;
  /** Delivery counts since this tracker was created. */
  stats(): ApiTrackerStats;
}

const MAX_QUEUE_SIZE = 1000;
const MAX_BATCH_SIZE = 500;
const MAX_BATCH_BYTES = 240 * 1024;
const REQUEST_TIMEOUT_MS = 3000;
const RETRY_WINDOW_MS = 90_000;
const SERVERLESS_DELIVERY_TIMEOUT_MS = 5000;
const BASE_BACKOFF_MS = 100;
const MAX_BACKOFF_MS = 10_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const DEFAULT_TRACKER_URL = "https://apitrace-api-f9lq.onrender.com";
const activeTrackers = new Set<TrackerState>();
let shutdownHandlersInstalled = false;
let beforeExitStarted = false;

interface TrackerState {
  flush(): Promise<void>;
  shutdown(): Promise<void>;
}

function report(level: "warn" | "error", message: string): void {
  try {
    console[level](`[apitrace-sdk] ${message}`);
  } catch {
    // Logging must never affect the host application.
  }
}

function installShutdownHandlers(): void {
  if (shutdownHandlersInstalled) return;
  shutdownHandlersInstalled = true;

  process.once("beforeExit", () => {
    if (beforeExitStarted) return;
    beforeExitStarted = true;
    void Promise.all([...activeTrackers].map((tracker) => tracker.shutdown())).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      report("error", `beforeExit flush failed: ${reason}`);
    });
  });

  const onSigterm = (): void => {
    // The SDK listener is prepended so host handlers are still visible here before they run.
    const hostAlreadyHandlesSigterm = process.listenerCount("SIGTERM") > 0;
    void Promise.all([...activeTrackers].map((tracker) => tracker.shutdown()))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        report("error", `SIGTERM flush failed: ${reason}`);
      })
      .finally(() => {
        // Preserve host-managed shutdown. If nobody else handled the signal, restore
        // Node's default termination behavior after the bounded flush attempt.
        process.removeListener("SIGTERM", onSigterm);
        if (hostAlreadyHandlesSigterm) return;
        try {
          process.kill(process.pid, "SIGTERM");
        } catch {
          process.exitCode = 143;
        }
      });
  };
  process.prependOnceListener("SIGTERM", onSigterm);
}

function isValidPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isIgnoredPath(path: string, ignorePaths: string[]): boolean {
  return ignorePaths.some((ignored) => {
    const normalized = ignored.endsWith("/") && ignored !== "/" ? ignored.slice(0, -1) : ignored;
    return path === normalized || (normalized !== "/" && path.startsWith(`${normalized}/`));
  });
}

function getRoutePattern(req: ApiTrackerRequest): string {
  const route = req.route?.path;
  if (route === undefined) return "unmatched";
  const routePattern = Array.isArray(route) ? route[0] : route;
  if (typeof routePattern !== "string") return "unmatched";
  return `${req.baseUrl ?? ""}${routePattern}` || "/";
}

function maskAddress(address: string): string {
  const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
  if (normalized.includes(".")) {
    const parts = normalized.split(".");
    return parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}.0` : normalized;
  }

  if (!normalized.includes(":")) return normalized;
  const halves = normalized.split("::");
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.length === 8 ? [...groups.slice(0, 4), "0", "0", "0", "0"].join(":") : normalized;
}

function getClientIp(req: ApiTrackerRequest, maskIp: boolean): string | undefined {
  const address = req.ip || req.socket?.remoteAddress;
  if (!address) return undefined;
  return maskIp ? maskAddress(address) : address;
}

export function apiTracker(options: ApiTrackerOptions): ApiTrackerMiddleware {
  if (!options || typeof options.apiKey !== "string" || options.apiKey.trim() === "") {
    throw new TypeError("apiTracker requires a non-empty apiKey.");
  }

  // trackerUrl is caller-provided and can be arbitrarily long; scan its trailing slash run once, then slice once.
  const configuredTrackerUrl = options.trackerUrl ?? DEFAULT_TRACKER_URL;
  let trackerUrlEnd = configuredTrackerUrl.length;
  while (trackerUrlEnd > 0 && configuredTrackerUrl.charCodeAt(trackerUrlEnd - 1) === 47) trackerUrlEnd -= 1;
  const trackerUrl = configuredTrackerUrl.slice(0, trackerUrlEnd);
  const batchSize = options.batchSize ?? 50;
  const flushIntervalMs = options.flushIntervalMs ?? 5000;
  const ignorePaths = options.ignorePaths ?? [];
  const maskIp = options.maskIp ?? false;
  const enabled = options.enabled ?? true;

  if (!isValidPositiveInteger(batchSize) || batchSize > MAX_BATCH_SIZE) {
    throw new RangeError(`batchSize must be an integer from 1 to ${MAX_BATCH_SIZE}.`);
  }
  if (!isValidPositiveInteger(flushIntervalMs)) {
    throw new RangeError("flushIntervalMs must be a positive integer.");
  }
  if (!Array.isArray(ignorePaths) || ignorePaths.some((path) => typeof path !== "string" || !path.startsWith("/"))) {
    throw new TypeError("ignorePaths must be an array of path strings that start with '/'.");
  }

  const queue: RequestLog[] = [];
  let flushPromise: Promise<void> | undefined;
  let closing = false;
  let closed = false;
  let shutdownDeadlineMs: number | undefined;
  let lastOverflowWarning = 0;
  let sent = 0;
  let dropped = 0;
  let wake: (() => void) | undefined;

  // Shutdown can cut a wait short, so a long Retry-After never holds the process open.
  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(timeout);
        resolve();
      };
    });
  }

  function takeBatch(): RequestLog[] {
    const batch: RequestLog[] = [];
    let payloadBytes = 2;
    while (queue.length > 0 && batch.length < batchSize) {
      const next = queue[0];
      const itemBytes = Buffer.byteLength(JSON.stringify(next), "utf8");
      const nextPayloadBytes = payloadBytes + itemBytes + (batch.length > 0 ? 1 : 0);
      if (nextPayloadBytes > MAX_BATCH_BYTES) {
        if (batch.length > 0) break;
        queue.shift();
        dropped += 1;
        report("warn", "dropped a request log larger than the ingest batch limit.");
        continue;
      }
      batch.push(queue.shift()!);
      payloadBytes = nextPayloadBytes;
    }
    return batch;
  }

  async function sendBatch(batch: RequestLog[], retryDeadline = Date.now() + RETRY_WINDOW_MS): Promise<void> {
    const payload = JSON.stringify(batch);
    let attempt = 0;
    let lastReason = "unknown error";
    while (Date.now() < retryDeadline) {
      const deadline = Math.min(retryDeadline, shutdownDeadlineMs ?? Number.POSITIVE_INFINITY);
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      try {
        const response = await fetch(`${trackerUrl}/v1/ingest`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${options.apiKey}`,
          },
          body: payload,
          signal: AbortSignal.timeout(Math.max(1, Math.min(REQUEST_TIMEOUT_MS, remaining))),
        });
        if (!response.ok) {
          lastReason = `ingest returned HTTP ${response.status}`;
          if (response.status === 429) {
            // Retry short rate limits. A daily quota asks for hours, so those logs are dropped.
            const waitMs = Number(response.headers?.get("retry-after")) * 1000;
            const timeLeft = Math.min(retryDeadline, shutdownDeadlineMs ?? Number.POSITIVE_INFINITY) - Date.now();
            if (waitMs > 0 && waitMs < timeLeft) {
              await sleep(waitMs);
              continue;
            }
            dropped += batch.length;
            return;
          }
          if (response.status < 500) {
            dropped += batch.length;
            report("error", `dropping ${batch.length} request log(s): ${lastReason}`);
            return;
          }
          throw new Error(lastReason);
        }
        sent += batch.length;
        return;
      } catch (error) {
        if (!lastReason.startsWith("ingest returned")) lastReason = "network request failed";
        const timeLeft = Math.min(retryDeadline, shutdownDeadlineMs ?? Number.POSITIVE_INFINITY) - Date.now();
        if (timeLeft <= 0) break;
        const backoff = Math.min(BASE_BACKOFF_MS * 2 ** Math.min(attempt, 10), MAX_BACKOFF_MS);
        // Jitter keeps many app instances from retrying at the same moment.
        await sleep(Math.min(backoff * (0.5 + Math.random() / 2), timeLeft));
        attempt += 1;
      }
    }
    dropped += batch.length;
    report("error", `dropping ${batch.length} request log(s) after retry window: ${lastReason}`);
  }

  function flushOne(retryDeadline?: number): Promise<void> {
    if (closed || queue.length === 0) return Promise.resolve();
    if (flushPromise) return flushPromise;

    const batch = takeBatch();
    if (batch.length === 0) return Promise.resolve();
    const current = sendBatch(batch, retryDeadline ?? Date.now() + RETRY_WINDOW_MS)
      .catch((error: unknown) => {
        report("error", "unexpected send failure.");
      })
      .finally(() => {
        if (flushPromise === current) flushPromise = undefined;
        if (!closing && !closed && queue.length > 0) queueMicrotask(() => void flushOne(retryDeadline));
      });
    flushPromise = current;
    return current;
  }

  async function flushPending(retryDeadline: number): Promise<void> {
    while (!closed && (flushPromise || queue.length > 0)) {
      const current = flushPromise ?? flushOne(retryDeadline);
      await current;
    }
  }

  async function flushAllWithinDeadline(): Promise<void> {
    const deadline = Date.now() + SHUTDOWN_TIMEOUT_MS;
    while (!closed && (flushPromise || queue.length > 0) && Date.now() < deadline) {
      const current = flushPromise ?? flushOne();
      const remaining = Math.max(0, deadline - Date.now());
      let timeout: NodeJS.Timeout | undefined;
      await Promise.race([
        current,
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, remaining);
        }),
      ]);
      if (timeout) clearTimeout(timeout);
      if (Date.now() >= deadline) break;
    }
    if (queue.length > 0) report("warn", `shutdown deadline reached with ${queue.length} queued request log(s).`);
  }

  const state: TrackerState = {
    flush: flushOne,
    async shutdown() {
      if (closed) return;
      closing = true;
      shutdownDeadlineMs = Date.now() + SHUTDOWN_TIMEOUT_MS;
      if (timer) clearInterval(timer);
      wake?.();
      await flushAllWithinDeadline();
      closed = true;
      activeTrackers.delete(state);
    },
  };

  const timer = setInterval(() => {
    const retryDeadline = options.waitUntil ? Date.now() + SERVERLESS_DELIVERY_TIMEOUT_MS : undefined;
    void flushOne(retryDeadline);
  }, flushIntervalMs);
  timer.unref();

  if (enabled) {
    activeTrackers.add(state);
    installShutdownHandlers();
  }

  const middleware = ((req, res, next) => {
    if (enabled && !closing && !closed) {
      try {
        if (!isIgnoredPath(req.path, ignorePaths)) {
          const startedAt = process.hrtime.bigint();
          res.once("finish", () => {
            try {
              const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
              const log: RequestLog = {
                method: req.method.slice(0, 32),
                route: getRoutePattern(req).slice(0, 2048),
                status: res.statusCode,
                ms,
                at: new Date().toISOString(),
              };
              const ip = getClientIp(req, maskIp);
              if (ip) log.ip = ip.slice(0, 64);

              if (queue.length === MAX_QUEUE_SIZE) {
                queue.shift();
                dropped += 1;
                if (Date.now() - lastOverflowWarning >= 5000) {
                  lastOverflowWarning = Date.now();
                  report("warn", `queue full; dropped the oldest request log (capacity ${MAX_QUEUE_SIZE}).`);
                }
              }
              queue.push(log);
              if (queue.length >= batchSize) {
                const retryDeadline = options.waitUntil ? Date.now() + SERVERLESS_DELIVERY_TIMEOUT_MS : undefined;
                void flushOne(retryDeadline);
              }
            } catch (error) {
              report("error", "failed to record a request.");
            }
          });

          if (options.waitUntil) {
            let resolveResponse: () => void = () => {};
            let responseDoneResolved = false;
            const responseDone = new Promise<void>((resolve) => { resolveResponse = resolve; });
            const markResponseDone = () => {
              if (responseDoneResolved) return;
              responseDoneResolved = true;
              resolveResponse();
            };
            res.once("finish", markResponseDone);
            res.once("close", markResponseDone);
            const delivery = responseDone.then(() => flushPending(Date.now() + SERVERLESS_DELIVERY_TIMEOUT_MS))
              .catch(() => report("error", "serverless background delivery failed."));
            try {
              options.waitUntil(delivery);
            } catch {
              report("error", "serverless waitUntil hook failed.");
            }
          }
        }
      } catch (error) {
        report("error", "middleware instrumentation failed.");
      }
    }
    next();
  }) as ApiTrackerMiddleware;

  middleware.flush = flushOne;
  middleware.shutdown = state.shutdown;
  middleware.stats = () => ({ sent, dropped, queued: queue.length });
  return middleware;
}
