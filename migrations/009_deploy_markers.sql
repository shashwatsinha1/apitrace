CREATE TABLE IF NOT EXISTS deploy_markers (
  id BIGSERIAL PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version TEXT NOT NULL CHECK (char_length(version) BETWEEN 1 AND 64),
  note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  deployed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS deploy_markers_project_deployed_at_idx
  ON deploy_markers (project_id, deployed_at DESC);

CREATE INDEX IF NOT EXISTS deploy_markers_project_created_at_idx
  ON deploy_markers (project_id, created_at DESC);
