CREATE TABLE IF NOT EXISTS uptime_monitors (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  interval_seconds INTEGER NOT NULL CHECK (interval_seconds IN (60, 300, 900)),
  status TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown', 'up', 'down')),
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_check_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS uptime_monitors_due_idx ON uptime_monitors (next_check_at);
CREATE INDEX IF NOT EXISTS uptime_monitors_project_idx ON uptime_monitors (project_id);

CREATE TABLE IF NOT EXISTS uptime_checks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monitor_id BIGINT NOT NULL REFERENCES uptime_monitors(id) ON DELETE CASCADE,
  ok BOOLEAN NOT NULL,
  status_code INTEGER,
  response_time_ms DOUBLE PRECISION NOT NULL,
  error TEXT,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS uptime_checks_monitor_time_idx ON uptime_checks (monitor_id, checked_at DESC);
