ALTER TABLE alert_rules
  ADD COLUMN IF NOT EXISTS endpoint_method TEXT,
  ADD COLUMN IF NOT EXISTS endpoint_route TEXT;

ALTER TABLE alert_events
  ADD COLUMN IF NOT EXISTS endpoint_method TEXT,
  ADD COLUMN IF NOT EXISTS endpoint_route TEXT;

ALTER TABLE alert_rules
  ADD CONSTRAINT alert_rules_endpoint_target_check
  CHECK ((endpoint_method IS NULL AND endpoint_route IS NULL) OR
         (endpoint_method IS NOT NULL AND endpoint_route IS NOT NULL));

ALTER TABLE alert_events
  ADD CONSTRAINT alert_events_endpoint_target_check
  CHECK ((endpoint_method IS NULL AND endpoint_route IS NULL) OR
         (endpoint_method IS NOT NULL AND endpoint_route IS NOT NULL));
