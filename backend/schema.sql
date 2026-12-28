CREATE TABLE IF NOT EXISTS scenario_runs (
  run_id UUID PRIMARY KEY,
  scenario_id TEXT NOT NULL,
  scenario_name TEXT NOT NULL,
  detector TEXT NOT NULL,
  seed DOUBLE PRECISION NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL,
  incident_id TEXT,
  ground_truth_root_cause TEXT,
  status TEXT NOT NULL,
  result JSONB NOT NULL,
  incident JSONB,
  alerts JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS scenario_runs_started_at_idx
  ON scenario_runs (started_at DESC);

CREATE TABLE IF NOT EXISTS scenario_run_telemetry (
  telemetry_id TEXT PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL,
  incident_id TEXT,
  service TEXT NOT NULL,
  metric_name TEXT,
  metric_value DOUBLE PRECISION,
  observed_at TIMESTAMPTZ NOT NULL,
  severity TEXT,
  detector TEXT,
  is_baseline BOOLEAN NOT NULL DEFAULT FALSE,
  is_anomaly BOOLEAN,
  anomaly_score DOUBLE PRECISION,
  isolation_forest_anomaly BOOLEAN,
  isolation_forest_score DOUBLE PRECISION,
  isolation_forest_severity TEXT,
  record JSONB NOT NULL
);

ALTER TABLE scenario_run_telemetry
  ADD COLUMN IF NOT EXISTS isolation_forest_anomaly BOOLEAN,
  ADD COLUMN IF NOT EXISTS isolation_forest_score DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS isolation_forest_severity TEXT;

CREATE INDEX IF NOT EXISTS scenario_run_telemetry_run_idx
  ON scenario_run_telemetry (run_id, observed_at DESC);

CREATE INDEX IF NOT EXISTS scenario_run_telemetry_filters_idx
  ON scenario_run_telemetry (scenario_id, service, detector, observed_at DESC);

CREATE TABLE IF NOT EXISTS service_degradation_predictions (
  prediction_id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  incident_id TEXT,
  service TEXT NOT NULL,
  metric TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL,
  record JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS service_degradation_predictions_filters_idx
  ON service_degradation_predictions (run_id, service, metric, generated_at DESC);

CREATE TABLE IF NOT EXISTS incident_remediations (
  remediation_id UUID PRIMARY KEY,
  incident_id TEXT NOT NULL UNIQUE,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  record JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS incident_remediations_filters_idx
  ON incident_remediations (incident_id, status, requested_at DESC);

CREATE TABLE IF NOT EXISTS remediation_audit_entries (
  audit_id UUID PRIMARY KEY,
  remediation_id UUID NOT NULL REFERENCES incident_remediations(remediation_id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL,
  action TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  details JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS remediation_audit_entries_remediation_idx
  ON remediation_audit_entries (remediation_id, occurred_at ASC);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id UUID PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  actor TEXT NOT NULL,
  action_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  incident_id TEXT,
  run_id TEXT,
  remediation_id TEXT,
  before_state JSONB,
  after_state JSONB,
  reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS audit_logs_incident_time_idx
  ON audit_logs (incident_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS audit_logs_run_time_idx
  ON audit_logs (run_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS audit_logs_action_time_idx
  ON audit_logs (action_type, timestamp DESC);

CREATE TABLE IF NOT EXISTS evaluation_batches (
  evaluation_id UUID PRIMARY KEY,
  status TEXT NOT NULL,
  config JSONB NOT NULL,
  total_runs INTEGER NOT NULL,
  completed_runs INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  error TEXT,
  summary JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS evaluation_batches_created_at_idx
  ON evaluation_batches (created_at DESC);

CREATE TABLE IF NOT EXISTS evaluation_run_results (
  id BIGSERIAL PRIMARY KEY,
  evaluation_id UUID NOT NULL REFERENCES evaluation_batches(evaluation_id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL,
  detector TEXT NOT NULL,
  repetition INTEGER NOT NULL,
  seed BIGINT NOT NULL,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL,
  ground_truth TEXT NOT NULL,
  detector_result JSONB NOT NULL,
  rca_rankings JSONB NOT NULL,
  metrics JSONB NOT NULL,
  alert_metrics JSONB NOT NULL,
  run_result JSONB NOT NULL,
  UNIQUE (evaluation_id, scenario_id, detector, repetition)
);

CREATE INDEX IF NOT EXISTS evaluation_run_results_batch_idx
  ON evaluation_run_results (evaluation_id, scenario_id, detector, repetition);

-- Canonical resource tables. The JSONB payloads preserve the public API
-- contract while these tables provide stable query and foreign-key targets.
CREATE TABLE IF NOT EXISTS components (
  component_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  component_type TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS dependencies (
  source_component_id TEXT NOT NULL REFERENCES components(component_id) ON DELETE CASCADE,
  target_component_id TEXT NOT NULL REFERENCES components(component_id) ON DELETE CASCADE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (source_component_id, target_component_id)
);

CREATE TABLE IF NOT EXISTS scenarios (
  scenario_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  definition JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS telemetry (
  telemetry_id TEXT PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  observed_at TIMESTAMPTZ NOT NULL,
  service TEXT NOT NULL,
  detector TEXT,
  record JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS telemetry_run_time_idx
  ON telemetry (run_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS alerts (
  alert_id TEXT PRIMARY KEY,
  run_id UUID REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  incident_id TEXT,
  observed_at TIMESTAMPTZ,
  service TEXT,
  severity TEXT,
  record JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS alerts_incident_time_idx
  ON alerts (incident_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS incidents (
  incident_id TEXT PRIMARY KEY,
  run_id UUID REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL,
  status TEXT,
  record JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS incidents_run_created_idx
  ON incidents (run_id, created_at DESC);

CREATE TABLE IF NOT EXISTS predictions (
  prediction_id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL,
  record JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS remediations (
  remediation_id UUID PRIMARY KEY,
  incident_id TEXT NOT NULL,
  run_id UUID NOT NULL REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  record JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS evaluation_runs (
  evaluation_run_id UUID PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  record JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS evaluation_results (
  evaluation_result_id BIGSERIAL PRIMARY KEY,
  evaluation_run_id UUID NOT NULL REFERENCES evaluation_runs(evaluation_run_id) ON DELETE CASCADE,
  run_id UUID REFERENCES scenario_runs(run_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL,
  record JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS evaluation_results_run_idx
  ON evaluation_results (evaluation_run_id);