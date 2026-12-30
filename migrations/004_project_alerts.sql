CREATE TABLE IF NOT EXISTS alert_rules (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK (metric IN ('error_rate', 'p95_latency')),
  threshold DOUBLE PRECISION NOT NULL CHECK (threshold >= 0),
  window_minutes INTEGER NOT NULL CHECK (window_minutes BETWEEN 1 AND 10080),
  minimum_request_count INTEGER NOT NULL CHECK (minimum_request_count > 0),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT alert_rules_error_rate_threshold_check
    CHECK (metric <> 'error_rate' OR threshold <= 100)
);

CREATE INDEX IF NOT EXISTS alert_rules_project_created_idx
  ON alert_rules (project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS alert_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  rule_id BIGINT REFERENCES alert_rules(id) ON DELETE SET NULL,
  metric TEXT NOT NULL CHECK (metric IN ('error_rate', 'p95_latency')),
  threshold DOUBLE PRECISION NOT NULL CHECK (threshold >= 0),
  window_minutes INTEGER NOT NULL CHECK (window_minutes BETWEEN 1 AND 10080),
  minimum_request_count INTEGER NOT NULL CHECK (minimum_request_count > 0),
  observed_value DOUBLE PRECISION NOT NULL CHECK (observed_value >= 0),
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  triggered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_reason TEXT CHECK (
    resolved_reason IS NULL OR resolved_reason IN ('recovered', 'disabled', 'rule_deleted')
  ),
  CONSTRAINT alert_events_resolution_state_check
    CHECK (
      (resolved_at IS NULL AND resolved_reason IS NULL)
      OR (resolved_at IS NOT NULL AND resolved_reason IS NOT NULL)
    ),
  CONSTRAINT alert_events_resolution_time_check
    CHECK (resolved_at IS NULL OR resolved_at >= triggered_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS alert_events_one_open_per_rule_idx
  ON alert_events (rule_id)
  WHERE rule_id IS NOT NULL AND resolved_at IS NULL;

CREATE INDEX IF NOT EXISTS alert_events_project_triggered_idx
  ON alert_events (project_id, triggered_at DESC);
