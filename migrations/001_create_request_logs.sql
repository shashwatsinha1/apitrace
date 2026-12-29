CREATE TABLE IF NOT EXISTS request_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  method TEXT NOT NULL CHECK (length(method) BETWEEN 1 AND 32),
  route TEXT NOT NULL CHECK (length(route) BETWEEN 1 AND 2048),
  status_code SMALLINT NOT NULL CHECK (status_code BETWEEN 100 AND 599),
  response_time_ms DOUBLE PRECISION NOT NULL CHECK (response_time_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS request_logs_created_at_idx
  ON request_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS request_logs_method_route_idx
  ON request_logs (method, route);
