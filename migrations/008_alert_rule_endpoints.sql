ALTER TABLE alert_rules
  ADD COLUMN IF NOT EXISTS endpoint_method TEXT,
  ADD COLUMN IF NOT EXISTS endpoint_route TEXT;

ALTER TABLE alert_events
  ADD COLUMN IF NOT EXISTS endpoint_method TEXT,
  ADD COLUMN IF NOT EXISTS endpoint_route TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'alert_rules_endpoint_target_check'
      AND conrelid = 'alert_rules'::regclass
  ) THEN
    ALTER TABLE alert_rules
      ADD CONSTRAINT alert_rules_endpoint_target_check
      CHECK ((endpoint_method IS NULL AND endpoint_route IS NULL) OR
             (endpoint_method IS NOT NULL AND endpoint_route IS NOT NULL));
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'alert_events_endpoint_target_check'
      AND conrelid = 'alert_events'::regclass
  ) THEN
    ALTER TABLE alert_events
      ADD CONSTRAINT alert_events_endpoint_target_check
      CHECK ((endpoint_method IS NULL AND endpoint_route IS NULL) OR
             (endpoint_method IS NOT NULL AND endpoint_route IS NOT NULL));
  END IF;
END;
$$;
