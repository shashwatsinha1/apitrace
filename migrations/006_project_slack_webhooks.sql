ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS slack_webhook_encrypted TEXT;

ALTER TABLE rate_limit_buckets
  DROP CONSTRAINT IF EXISTS rate_limit_buckets_scope_check;

ALTER TABLE rate_limit_buckets
  ADD CONSTRAINT rate_limit_buckets_scope_check
  CHECK (scope IN ('signup_account', 'login_account', 'ingest_key', 'slack_webhook_test', 'deploy_marker_key'));
