CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  scope TEXT NOT NULL CHECK (scope IN ('signup_account', 'login_account', 'ingest_key')),
  key_hash BYTEA NOT NULL CHECK (octet_length(key_hash) = 32),
  hit_count INTEGER NOT NULL CHECK (hit_count > 0),
  window_ends_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key_hash)
);

CREATE INDEX IF NOT EXISTS rate_limit_buckets_window_ends_at_idx
  ON rate_limit_buckets (window_ends_at);
