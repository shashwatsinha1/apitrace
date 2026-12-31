const ALLOWED_FIELDS = new Set(["errorCode", "ruleId", "port", "statusCode", "logCount"]);

export function createLogger(sink = console) {
  function write(level, event, fields = {}) {
    const record = { timestamp: new Date().toISOString(), level, event };
    for (const [key, value] of Object.entries(fields)) {
      if (!ALLOWED_FIELDS.has(key)) continue;
      if (key === "errorCode") {
        record[key] = typeof value === "string" && /^[A-Z0-9_]{1,40}$/.test(value) ? value : "unknown";
      } else if (Number.isSafeInteger(value) && value >= 0) record[key] = value;
    }
    sink[level](JSON.stringify(record));
  }
  return {
    info: (event, fields) => write("log", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}

export const logger = createLogger();
