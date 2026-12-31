CREATE TABLE IF NOT EXISTS project_daily_ingest_usage (
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL,
  logs_used INTEGER NOT NULL CHECK (logs_used > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, usage_date)
);

CREATE INDEX IF NOT EXISTS project_daily_ingest_usage_date_idx
  ON project_daily_ingest_usage (usage_date);

INSERT INTO project_daily_ingest_usage (project_id, usage_date, logs_used)
SELECT project_id, (created_at AT TIME ZONE 'UTC')::date, COUNT(*)::int
FROM request_logs
WHERE project_id IS NOT NULL
  AND created_at >= ((now() AT TIME ZONE 'UTC')::date::timestamp AT TIME ZONE 'UTC')
GROUP BY project_id, (created_at AT TIME ZONE 'UTC')::date
ON CONFLICT (project_id, usage_date) DO NOTHING;
