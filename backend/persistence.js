const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

let pool = null;
let configured = false;
let available = false;
let availabilityCheck = null;
const evaluationBatches = new Map();

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function isLocalDatabaseUrl(connectionString) {
  try {
    const hostname = new URL(connectionString).hostname.toLowerCase();
    return ['localhost', '127.0.0.1', '::1', '[::1]', 'database'].includes(hostname);
  } catch {
    return false;
  }
}

function configure(connectionString) {
  const databaseUrl = connectionString || process.env.DATABASE_URL;
  const pgEnvironmentConfigured = [
    'PGHOST',
    'PGPORT',
    'PGDATABASE',
    'PGUSER',
    'PGPASSWORD'
  ].some((name) => Boolean(process.env[name]));
  configured = Boolean(databaseUrl || pgEnvironmentConfigured);
  available = false;
  if (configured && !pool) {
    const useSsl = process.env.PGSSLMODE === 'require' ||
      process.env.NODE_ENV === 'production' ||
      Boolean(databaseUrl && !isLocalDatabaseUrl(databaseUrl));
    pool = new Pool({
      ...(databaseUrl ? { connectionString: databaseUrl } : {}),
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
      max: Number(process.env.DB_POOL_MAX || 10),
      connectionTimeoutMillis: Number(process.env.DB_CONNECTION_TIMEOUT_MS || 3000),
      idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS || 30000)
    });
  }
}

function isEnabled() {
  return available && pool !== null;
}

function isConfigured() {
  return configured;
}

function isUnavailable() {
  return configured && !available;
}

function markUnavailable() {
  available = false;
}

async function checkAvailability() {
  if (!pool) {
    return false;
  }
  if (availabilityCheck) {
    return availabilityCheck;
  }

  availabilityCheck = pool.query('SELECT 1')
    .then(() => {
      available = true;
      return true;
    })
    .catch((error) => {
      available = false;
      console.error(`PostgreSQL availability check failed: ${error.message}`);
      return false;
    })
    .finally(() => {
      availabilityCheck = null;
    });

  return availabilityCheck;
}

async function initialize() {
  if (!pool) {
    return false;
  }

  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  const configuredAttempts = Number(process.env.DB_INITIALIZATION_ATTEMPTS);
  const attempts = Number.isSafeInteger(configuredAttempts) && configuredAttempts > 0
    ? configuredAttempts
    : 3;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await pool.query('SELECT 1');
      await pool.query(schema);
      available = true;
      return true;
    } catch (error) {
      const transientError = [
        'ECONNREFUSED',
        'ECONNRESET',
        '57P01',
        '57P02',
        '57P03',
        '08000',
        '08003',
        '08006'
      ].includes(error.code) ||
        /connection|timeout|postgres/i.test(error.message || '');
      if (!transientError || attempt === attempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  return false;
}

function numericValue(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function saveScenarioRun({ run, result, telemetry, incident, alerts }) {
  if (!pool) {
    return;
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO scenario_runs (
        run_id, scenario_id, scenario_name, detector, seed,
        started_at, completed_at, incident_id, ground_truth_root_cause,
        status, result, incident, alerts
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11::jsonb, $12::jsonb, $13::jsonb
      )`,
      [
        run.runId,
        run.scenarioId,
        run.scenarioName,
        run.detector,
        run.seed,
        run.startedAt,
        run.completedAt,
        run.incidentId == null ? null : String(run.incidentId),
        run.groundTruthRootCause || null,
        run.status,
        JSON.stringify(result),
        JSON.stringify(incident),
        JSON.stringify(alerts)
      ]
    );

    await client.query(
      `INSERT INTO scenarios (scenario_id, name, definition)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (scenario_id) DO UPDATE SET
         name = EXCLUDED.name, definition = EXCLUDED.definition,
         updated_at = now()`,
      [run.scenarioId, run.scenarioName, JSON.stringify({
        scenarioId: run.scenarioId,
        name: run.scenarioName,
        groundTruthRootCause: run.groundTruthRootCause
      })]
    );

    if (incident?.id != null) {
      await client.query(
        `INSERT INTO incidents (incident_id, run_id, created_at, status, record)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         ON CONFLICT (incident_id) DO UPDATE SET
           status = EXCLUDED.status, record = EXCLUDED.record`,
        [
          String(incident.id),
          run.runId,
          incident.createdAt || run.completedAt,
          incident.status || null,
          JSON.stringify(incident)
        ]
      );
    }

    for (const alert of alerts || []) {
      await client.query(
        `INSERT INTO alerts (
          alert_id, run_id, incident_id, observed_at, service, severity, record
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        ON CONFLICT (alert_id) DO UPDATE SET
          incident_id = EXCLUDED.incident_id, severity = EXCLUDED.severity,
          record = EXCLUDED.record`,
        [
          String(alert.id),
          run.runId,
          alert.incidentId == null ? null : String(alert.incidentId),
          alert.timestamp || run.completedAt,
          alert.service || null,
          alert.severity || alert.latestSeverity || null,
          JSON.stringify(alert)
        ]
      );
    }

    if (telemetry.length > 0) {
      const values = [];
      const placeholders = telemetry.map((record, index) => {
        const offset = index * 17;
        const metricName = record.metric_name ?? record.metricName ?? null;
        const anomalyScore = numericValue(
          record.isolationForestScore ?? record.zScore ?? record.detectedSeverityScore ??
          record.severityScore ?? record.anomalyScore
        );

        values.push(
          String(record.id),
          run.runId,
          run.scenarioId,
          record.incidentId == null ? null : String(record.incidentId),
          String(record.service || 'unknown'),
          metricName,
          numericValue(record.metric_value ?? record.metricValue),
          record.timestamp,
          String(record.detectedSeverity ?? record.zScoreSeverity ?? record.severity ?? 'info'),
          String(record.selectedDetector || record.detector || run.detector),
          Boolean(record.isBaseline),
          typeof record.isAnomaly === 'boolean' ? record.isAnomaly : null,
          anomalyScore,
          typeof record.isolationForestAnomaly === 'boolean'
            ? record.isolationForestAnomaly
            : null,
          numericValue(record.isolationForestScore),
          record.isolationForestSeverity || null,
          JSON.stringify(record)
        );

        return `(${Array.from({ length: 16 }, (_, field) => `$${offset + field + 1}`).join(', ')}, $${offset + 17}::jsonb)`;
      });

      await client.query(
        `INSERT INTO scenario_run_telemetry (
          telemetry_id, run_id, scenario_id, incident_id, service,
          metric_name, metric_value, observed_at, severity, detector,
          is_baseline, is_anomaly, anomaly_score,
          isolation_forest_anomaly, isolation_forest_score,
          isolation_forest_severity, record
        ) VALUES ${placeholders.join(', ')}`,
        values
      );

      await client.query(
        `INSERT INTO telemetry (telemetry_id, run_id, observed_at, service, detector, record)
         SELECT telemetry_id, run_id, observed_at, service, detector, record
         FROM scenario_run_telemetry
         WHERE run_id = $1
         ON CONFLICT (telemetry_id) DO UPDATE SET record = EXCLUDED.record`,
        [run.runId]
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

}

async function saveReferenceData({ scenarios = [], components = [], dependencies = [] }) {
  if (!pool) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const component of components) {
      await client.query(
        `INSERT INTO components (component_id, name, component_type, metadata)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (component_id) DO UPDATE SET
           name = EXCLUDED.name, component_type = EXCLUDED.component_type,
           metadata = EXCLUDED.metadata`,
        [component.id, component.name, component.type || null, JSON.stringify(component)]
      );
    }
    for (const dependency of dependencies) {
      await client.query(
        `INSERT INTO dependencies (source_component_id, target_component_id, metadata)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (source_component_id, target_component_id) DO UPDATE SET
           metadata = EXCLUDED.metadata`,
        [dependency.dependent, dependency.dependency, JSON.stringify(dependency)]
      );
    }
    for (const scenario of scenarios) {
      await client.query(
        `INSERT INTO scenarios (scenario_id, name, definition)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (scenario_id) DO UPDATE SET
           name = EXCLUDED.name, definition = EXCLUDED.definition,
           updated_at = now()`,
        [scenario.id, scenario.name, JSON.stringify(scenario)]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function toRunSummary(row) {
  return {
    runId: row.run_id,
    scenarioId: row.scenario_id,
    scenario: row.scenario_name,
    detector: row.detector,
    seed: Number(row.seed),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    incidentId: row.incident_id,
    status: row.status
  };
}

async function listScenarioRuns(limit) {
  const { rows } = await pool.query(
    `SELECT run_id, scenario_id, scenario_name, detector, seed,
            started_at, completed_at, incident_id, status
     FROM scenario_runs
     ORDER BY started_at DESC
     LIMIT $1`,
    [limit]
  );

  return rows.map(toRunSummary);
}

async function getScenarioRun(runId) {
  const { rows } = await pool.query(
    `SELECT run_id, scenario_id, scenario_name, detector, seed,
            started_at, completed_at, incident_id, status, result,
            incident, alerts
     FROM scenario_runs
     WHERE run_id = $1`,
    [runId]
  );

  if (rows.length === 0) {
    return null;
  }

  const row = rows[0];
  const telemetryResult = await pool.query(
    `SELECT record, incident_id
     FROM scenario_run_telemetry
     WHERE run_id = $1
     ORDER BY observed_at ASC, telemetry_id ASC`,
    [runId]
  );
  const telemetryRecords = telemetryResult.rows.map(({ record, incident_id }) => ({
    ...record,
    incidentId: record.incidentId ?? incident_id
  }));

  return {
    ...row.result,
    run: toRunSummary(row),
    incident: row.incident,
    alerts: row.alerts,
    telemetryRecords,
    rcaRanking: row.incident?.rca?.dependencyAware?.ranking || []
  };
}

async function listScenarioTelemetry(filters) {
  const conditions = [];
  const values = [];
  const addCondition = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };

  if (filters.runId) addCondition('run_id = ?::uuid', filters.runId);
  if (filters.scenarioId) addCondition('scenario_id = ?', filters.scenarioId);
  if (filters.service) addCondition('service = ?', filters.service);
  if (filters.detector) addCondition('detector = ?', filters.detector);
  if (filters.from) addCondition('observed_at >= ?::timestamptz', filters.from);
  if (filters.to) addCondition('observed_at <= ?::timestamptz', filters.to);

  values.push(filters.limit);
  const limitParameter = `$${values.length}`;
  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';
  const { rows } = await pool.query(
    `SELECT record, incident_id
     FROM scenario_run_telemetry
     ${whereClause}
     ORDER BY observed_at DESC
     LIMIT ${limitParameter}`,
    values
  );

  return rows.map(({ record, incident_id }) => ({
    ...record,
    incidentId: record.incidentId ?? incident_id
  }));
}

async function savePrediction(prediction) {
  if (!pool) {
    return;
  }

  await pool.query(
    `INSERT INTO service_degradation_predictions (
      prediction_id, run_id, incident_id, service, metric, generated_at, record
    ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      prediction.predictionId,
      prediction.runId,
      prediction.incidentId,
      prediction.service,
      prediction.metric,
      prediction.generatedAt,
      JSON.stringify(prediction)
    ]
  );
  await pool.query(
    `INSERT INTO predictions (prediction_id, run_id, created_at, record)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (prediction_id) DO UPDATE SET record = EXCLUDED.record`,
    [
      prediction.predictionId,
      prediction.runId,
      prediction.generatedAt,
      JSON.stringify(prediction)
    ]
  );
}

async function listPredictions(filters) {
  if (!pool) {
    return [];
  }

  const conditions = [];
  const values = [];
  const addCondition = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };

  if (filters.runId) addCondition('run_id = ?::uuid', filters.runId);
  if (filters.service) addCondition('service = ?', filters.service);
  if (filters.metric) addCondition('metric = ?', filters.metric);
  if (filters.from) addCondition('generated_at >= ?::timestamptz', filters.from);
  if (filters.to) addCondition('generated_at <= ?::timestamptz', filters.to);

  values.push(filters.limit);
  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';
  const { rows } = await pool.query(
    `SELECT record
     FROM service_degradation_predictions
     ${whereClause}
     ORDER BY generated_at DESC
     LIMIT $${values.length}`,
    values
  );

  return rows.map(({ record }) => record);
}

async function findScenarioIncident(incidentId) {
  if (!pool) {
    return null;
  }

  const { rows } = await pool.query(
    `SELECT run_id, incident, alerts
     FROM scenario_runs
     WHERE incident->>'id' = $1
     ORDER BY completed_at DESC
     LIMIT 1`,
    [String(incidentId)]
  );
  if (rows.length === 0) {
    return null;
  }

  const telemetryResult = await pool.query(
    `SELECT record
     FROM scenario_run_telemetry
     WHERE run_id = $1
     ORDER BY observed_at ASC, telemetry_id ASC`,
    [rows[0].run_id]
  );

  return {
    runId: rows[0].run_id,
    incident: rows[0].incident,
    alerts: rows[0].alerts,
    telemetry: telemetryResult.rows.map(({ record }) => record)
  };
}

async function findRemediationByIncident(incidentId) {
  if (!pool) {
    return null;
  }

  const { rows } = await pool.query(
    `SELECT record
     FROM incident_remediations
     WHERE incident_id = $1`,
    [String(incidentId)]
  );
  if (rows.length === 0) {
    return null;
  }

  return rows[0].record;
}

async function findRemediation(remediationId) {
  if (!pool) {
    return null;
  }

  const { rows } = await pool.query(
    `SELECT record
     FROM incident_remediations
     WHERE remediation_id = $1`,
    [remediationId]
  );
  return rows[0]?.record || null;
}

async function listRemediations(filters) {
  if (!pool) {
    return [];
  }

  const conditions = [];
  const values = [];
  const addCondition = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };

  if (filters.incidentId) addCondition('incident_id = ?', filters.incidentId);
  if (filters.status) addCondition('status = ?', filters.status);
  if (filters.from) addCondition('requested_at >= ?::timestamptz', filters.from);
  if (filters.to) addCondition('requested_at <= ?::timestamptz', filters.to);
  values.push(filters.limit);
  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';
  const { rows } = await pool.query(
    `SELECT record
     FROM incident_remediations
     ${whereClause}
     ORDER BY requested_at DESC
     LIMIT $${values.length}`,
    values
  );
  return rows.map(({ record }) => record);
}

async function saveRemediationChange({
  remediation,
  incident,
  alerts,
  auditEntries,
  recoveryTelemetry
}) {
  if (!pool) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO incident_remediations (
        remediation_id, incident_id, run_id, status, requested_at, updated_at, record
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
      ON CONFLICT (remediation_id) DO UPDATE SET
        status = EXCLUDED.status,
        updated_at = EXCLUDED.updated_at,
        record = EXCLUDED.record`,
      [
        remediation.remediationId,
        String(remediation.incidentId),
        remediation.runId,
        remediation.status,
        remediation.requestedAt,
        remediation.updatedAt,
        JSON.stringify(remediation)
      ]
    );
    await client.query(
      `INSERT INTO remediations (
        remediation_id, incident_id, run_id, status, updated_at, record
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      ON CONFLICT (remediation_id) DO UPDATE SET
        status = EXCLUDED.status, updated_at = EXCLUDED.updated_at,
        record = EXCLUDED.record`,
      [
        remediation.remediationId,
        String(remediation.incidentId),
        remediation.runId,
        remediation.status,
        remediation.updatedAt,
        JSON.stringify(remediation)
      ]
    );
    await client.query(
      `UPDATE scenario_runs
       SET incident = $1::jsonb, alerts = $2::jsonb
       WHERE run_id = $3`,
      [JSON.stringify(incident), JSON.stringify(alerts), remediation.runId]
    );

    for (const entry of auditEntries) {
      await client.query(
        `INSERT INTO remediation_audit_entries (
          audit_id, remediation_id, incident_id, action, occurred_at, details
        ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
        ON CONFLICT (audit_id) DO NOTHING`,
        [
          entry.auditId,
          remediation.remediationId,
          String(remediation.incidentId),
          entry.action,
          entry.occurredAt,
          JSON.stringify(entry.details)
        ]
      );
    }

    if (recoveryTelemetry) {
      await client.query(
        `INSERT INTO scenario_run_telemetry (
          telemetry_id, run_id, scenario_id, incident_id, service,
          metric_name, metric_value, observed_at, severity, detector,
          is_baseline, is_anomaly, anomaly_score,
          isolation_forest_anomaly, isolation_forest_score,
          isolation_forest_severity, record
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          FALSE, NULL, NULL, NULL, NULL, NULL, $11::jsonb
        )
        ON CONFLICT (telemetry_id) DO NOTHING`,
        [
          String(recoveryTelemetry.id),
          remediation.runId,
          recoveryTelemetry.scenarioId,
          String(remediation.incidentId),
          recoveryTelemetry.service,
          recoveryTelemetry.metric_name,
          numericValue(recoveryTelemetry.metric_value),
          recoveryTelemetry.timestamp,
          recoveryTelemetry.severity,
          'simulated-remediation',
          JSON.stringify(recoveryTelemetry)
        ]
      );
      await client.query(
        `INSERT INTO telemetry (
          telemetry_id, run_id, observed_at, service, detector, record
        ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
        ON CONFLICT (telemetry_id) DO UPDATE SET record = EXCLUDED.record`,
        [
          String(recoveryTelemetry.id),
          remediation.runId,
          recoveryTelemetry.timestamp,
          recoveryTelemetry.service,
          'simulated-remediation',
          JSON.stringify(recoveryTelemetry)
        ]
      );
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function listRemediationAuditEntries(remediationId) {
  if (!pool) {
    return [];
  }

  const { rows } = await pool.query(
    `SELECT audit_id, action, occurred_at, details
     FROM remediation_audit_entries
     WHERE remediation_id = $1
     ORDER BY occurred_at ASC`,
    [remediationId]
  );
  return rows.map((row) => ({
    auditId: row.audit_id,
    action: row.action,
    occurredAt: row.occurred_at,
    details: row.details
  }));
}

async function saveAuditLog(entry) {
  if (!pool) {
    return;
  }

  await pool.query(
    `INSERT INTO audit_logs (
      audit_id, timestamp, actor, action_type, entity_type, entity_id,
      incident_id, run_id, remediation_id, before_state, after_state,
      reason, metadata
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9,
      $10::jsonb, $11::jsonb, $12, $13::jsonb
    )
    ON CONFLICT (audit_id) DO NOTHING`,
    [
      entry.auditId,
      entry.timestamp,
      entry.actor,
      entry.actionType,
      entry.entityType,
      String(entry.entityId),
      entry.incidentId == null ? null : String(entry.incidentId),
      entry.runId == null ? null : String(entry.runId),
      entry.remediationId == null ? null : String(entry.remediationId),
      entry.beforeState == null ? null : JSON.stringify(entry.beforeState),
      entry.afterState == null ? null : JSON.stringify(entry.afterState),
      entry.reason,
      JSON.stringify(entry.metadata || {})
    ]
  );
}

async function listAuditLogs(filters) {
  const conditions = [];
  const values = [];
  const addCondition = (sql, value) => {
    values.push(value);
    conditions.push(sql.replace('?', `$${values.length}`));
  };

  if (filters.incidentId) {
    values.push(filters.incidentId, filters.incidentId);
    conditions.push(
      `(incident_id = $${values.length - 1} OR run_id = (
        SELECT run_id::text FROM scenario_runs
        WHERE incident->>'id' = $${values.length}
        ORDER BY completed_at DESC
        LIMIT 1
      ))`
    );
  }
  if (filters.runId) addCondition('run_id = ?', filters.runId);
  if (filters.remediationId) addCondition('remediation_id = ?', filters.remediationId);
  if (filters.actionType) addCondition('action_type = ?', filters.actionType);
  if (filters.from) addCondition('timestamp >= ?::timestamptz', filters.from);
  if (filters.to) addCondition('timestamp <= ?::timestamptz', filters.to);
  values.push(filters.limit);
  const limitParameter = `$${values.length}`;
  values.push(filters.offset);
  const offsetParameter = `$${values.length}`;
  const whereClause = conditions.length > 0
    ? `WHERE ${conditions.join(' AND ')}`
    : '';
  const { rows } = await pool.query(
    `SELECT audit_id, timestamp, actor, action_type, entity_type, entity_id,
            incident_id, run_id, remediation_id, before_state, after_state,
            reason, metadata
     FROM audit_logs
     ${whereClause}
     ORDER BY timestamp DESC, audit_id DESC
     LIMIT ${limitParameter} OFFSET ${offsetParameter}`,
    values
  );
  return rows.map((row) => ({
    auditId: row.audit_id,
    timestamp: row.timestamp,
    actor: row.actor,
    actionType: row.action_type,
    entityType: row.entity_type,
    entityId: row.entity_id,
    incidentId: row.incident_id,
    runId: row.run_id,
    remediationId: row.remediation_id,
    beforeState: row.before_state,
    afterState: row.after_state,
    reason: row.reason,
    metadata: row.metadata
  }));
}

function mergeAlert(previous, current) {
  if (!previous) {
    return current;
  }

  const evidence = new Map();
  [...(previous.evidence || []), ...(current.evidence || [])].forEach((item) => {
    const key = item.id ?? JSON.stringify(item);
    evidence.set(String(key), item);
  });

  return {
    ...previous,
    ...current,
    evidence: [...evidence.values()],
    occurrenceCount: Math.max(
      Number(previous.occurrenceCount || 0),
      Number(current.occurrenceCount || 0)
    )
  };
}

function mergeIncident(previous, current) {
  if (!previous) {
    return current;
  }

  const mergeByKey = (first, second, keyFor) => {
    const values = new Map();
    [...(first || []), ...(second || [])].forEach((item) => {
      values.set(String(keyFor(item)), item);
    });
    return [...values.values()];
  };

  return {
    ...previous,
    ...current,
    alertIds: mergeByKey(previous.alertIds, current.alertIds, String),
    alertEvidence: mergeByKey(
      previous.alertEvidence,
      current.alertEvidence,
      (item) => `${item.alertId}-${item.evidence?.id ?? item.evidence?.runId ?? ''}`
    ),
    affectedServices: [...new Set([
      ...(previous.affectedServices || []),
      ...(current.affectedServices || [])
    ])]
  };
}

async function loadSnapshots() {
  if (!pool) {
    return { alerts: [], incidents: [] };
  }

  const { rows } = await pool.query(
    `SELECT incident, alerts
     FROM scenario_runs
     ORDER BY completed_at ASC, run_id ASC`
  );
  const alertsById = new Map();
  const incidentsById = new Map();

  rows.forEach((row) => {
    if (row.incident?.id != null) {
      const key = String(row.incident.id);
      incidentsById.set(key, mergeIncident(incidentsById.get(key), row.incident));
    }
    (row.alerts || []).forEach((alert) => {
      const key = String(alert.id);
      alertsById.set(key, mergeAlert(alertsById.get(key), alert));
    });
  });

  return {
    alerts: [...alertsById.values()],
    incidents: [...incidentsById.values()]
  };
}

async function clearScenarioRuns() {
  if (pool) {
    await pool.query('DELETE FROM audit_logs');
    await pool.query('DELETE FROM scenario_runs');
  }
}

async function createEvaluationBatch(batch) {
  const stored = { ...cloneJson(batch), results: [] };
  evaluationBatches.set(batch.evaluationId, stored);

  if (pool) {
    await pool.query(
      `INSERT INTO evaluation_batches (
        evaluation_id, status, config, total_runs, completed_runs,
        created_at, started_at, completed_at, error, summary
      ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [
        batch.evaluationId,
        batch.status,
        JSON.stringify(batch.config),
        batch.totalRuns,
        batch.completedRuns,
        batch.createdAt,
        batch.startedAt,
        batch.completedAt,
        batch.error,
        JSON.stringify(batch)
      ]
    );
    await pool.query(
      `INSERT INTO evaluation_runs (evaluation_run_id, status, created_at, record)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (evaluation_run_id) DO UPDATE SET
         status = EXCLUDED.status, record = EXCLUDED.record`,
      [
        batch.evaluationId,
        batch.status,
        batch.createdAt,
        JSON.stringify(batch)
      ]
    );
  }
}

async function updateEvaluationBatch(batch) {
  const previous = evaluationBatches.get(batch.evaluationId);
  evaluationBatches.set(batch.evaluationId, {
    ...cloneJson(batch),
    results: previous?.results || []
  });

  if (pool) {
    await pool.query(
      `UPDATE evaluation_batches
       SET status = $2, total_runs = $3, completed_runs = $4,
           started_at = $5, completed_at = $6, error = $7,
           summary = $8::jsonb
       WHERE evaluation_id = $1`,
      [
        batch.evaluationId,
        batch.status,
        batch.totalRuns,
        batch.completedRuns,
        batch.startedAt,
        batch.completedAt,
        batch.error,
        JSON.stringify(batch)
      ]
    );
    await pool.query(
      `UPDATE evaluation_runs
       SET status = $2, record = $3::jsonb
       WHERE evaluation_run_id = $1`,
      [batch.evaluationId, batch.status, JSON.stringify(batch)]
    );
  }
}

async function appendEvaluationRun(evaluationId, result) {
  const batch = evaluationBatches.get(evaluationId);
  if (batch) {
    batch.results.push(cloneJson(result));
  }

  if (pool) {
    await pool.query(
      `INSERT INTO evaluation_run_results (
        evaluation_id, scenario_id, detector, repetition, seed, run_id,
        started_at, completed_at, ground_truth, detector_result,
        rca_rankings, metrics, alert_metrics, run_result
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb,
        $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb
      )`,
      [
        evaluationId,
        result.scenarioId,
        result.detector,
        result.repetition,
        result.seed,
        result.runId,
        result.startedAt,
        result.completedAt,
        result.groundTruth,
        JSON.stringify(result.detectorResult),
        JSON.stringify(result.rcaRankings),
        JSON.stringify(result.metrics),
        JSON.stringify(result.alertMetrics),
        JSON.stringify(result.runResult)
      ]
    );
    await pool.query(
      `INSERT INTO evaluation_results (
        evaluation_run_id, run_id, created_at, record
      ) VALUES ($1, $2, $3, $4::jsonb)`,
      [
        evaluationId,
        result.runId,
        result.completedAt,
        JSON.stringify(result)
      ]
    );
  }
}

async function listEvaluationBatches(limit = 100) {
  if (pool) {
    const { rows } = await pool.query(
      `SELECT summary
       FROM evaluation_batches
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );
    return rows.map((row) => row.summary);
  }

  return [...evaluationBatches.values()]
    .map(({ results, ...summary }) => summary)
    .sort((first, second) => new Date(second.createdAt) - new Date(first.createdAt))
    .slice(0, limit);
}

async function getEvaluationBatch(evaluationId) {
  if (pool) {
    const { rows } = await pool.query(
      `SELECT summary
       FROM evaluation_batches
       WHERE evaluation_id = $1`,
      [evaluationId]
    );
    if (rows.length === 0) {
      return null;
    }
    const resultRows = await pool.query(
      `SELECT scenario_id, detector, repetition, seed, run_id, started_at,
              completed_at, ground_truth, detector_result, rca_rankings,
              metrics, alert_metrics, run_result
       FROM evaluation_run_results
       WHERE evaluation_id = $1
       ORDER BY scenario_id, detector, repetition`,
      [evaluationId]
    );
    return {
      ...rows[0].summary,
      results: resultRows.rows.map((row) => ({
        scenarioId: row.scenario_id,
        detector: row.detector,
        repetition: row.repetition,
        seed: Number(row.seed),
        runId: row.run_id,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        groundTruth: row.ground_truth,
        detectorResult: row.detector_result,
        rcaRankings: row.rca_rankings,
        metrics: row.metrics,
        alertMetrics: row.alert_metrics,
        runResult: row.run_result
      }))
    };
  }

  const batch = evaluationBatches.get(evaluationId);
  return batch ? cloneJson(batch) : null;
}

async function clearEvaluationBatches() {
  evaluationBatches.clear();
  if (pool) {
    await pool.query('DELETE FROM evaluation_batches');
  }
}

async function close() {
  if (pool) {
    await pool.end();
    pool = null;
  }
  available = false;
}

module.exports = {
  configure,
  isEnabled,
  isConfigured,
  isUnavailable,
  markUnavailable,
  checkAvailability,
  initialize,
  saveReferenceData,
  saveScenarioRun,
  listScenarioRuns,
  getScenarioRun,
  listScenarioTelemetry,
  savePrediction,
  listPredictions,
  findScenarioIncident,
  findRemediationByIncident,
  findRemediation,
  listRemediations,
  saveRemediationChange,
  listRemediationAuditEntries,
  saveAuditLog,
  listAuditLogs,
  loadSnapshots,
  clearScenarioRuns,
  createEvaluationBatch,
  updateEvaluationBatch,
  appendEvaluationRun,
  listEvaluationBatches,
  getEvaluationBatch,
  clearEvaluationBatches,
  close
};