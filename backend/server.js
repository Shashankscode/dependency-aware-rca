if (require.main === module) {
  require('dotenv').config();
}

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { performance } = require('node:perf_hooks');
const persistence = require('./persistence');
const { aggregateEvaluationResults } = require('./evaluationRunner');

const {
  buildBaselineStatistics,
  detectZScoreAnomalies
} = require('./zScoreDetector');

const {
  detectAnomalies
} = require('./anomalyDetector');
const {
  detectIsolationForestAnomalies
} = require('./isolationForestDetector');

const {
  createNormalTelemetry
} = require('./normalTelemetry');
const {
  metricThresholds,
  calculatePrediction
} = require('./predictions');

const {
  evaluateRcaResult,
  evaluateAnomalyDetection
} = require('./evaluation');

const {
  calculateSeverityRca,
  calculateTimingRca,
  calculateDependencyAwareRca,
  calculateFullRca
} = require('./rca');

const {
  scenarios,
  getScenario,
  createSeededRandom,
  randomBetween,
  DEFAULT_EXPERIMENT_SEED,
  getScenarioExperimentConfig
} = require('./scenarios');

const {
  components,
  dependencies,
  getAllDependents,
  getDirectDependencies
} = require('./topology');

const {
  getCorrelationSettings,
  recordAlert,
  setCorrelationSettings
} = require('./alertCorrelation');

const app = express();
const PORT = Number(process.env.PORT || 3001);
const CORS_ORIGINS = new Set(['http://localhost:5173', ...(process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean)]);

app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || CORS_ORIGINS.has(origin.replace(/\/+$/, '')));
  }
}));
app.use(express.json({ limit: process.env.REQUEST_BODY_LIMIT || '1mb' }));

const requestWindows = new Map();
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS || 60000);
const SCENARIO_RATE_LIMIT = Number(process.env.SCENARIO_RATE_LIMIT || 10);
const EVALUATION_RATE_LIMIT = Number(process.env.EVALUATION_RATE_LIMIT || 3);

function rateLimit(key, limit) {
  const now = Date.now();
  const current = requestWindows.get(key);
  if (!current || now - current.startedAt >= RATE_LIMIT_WINDOW_MS) {
    requestWindows.set(key, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
}

app.use(async (req, res, next) => {
  if (persistence.isUnavailable() && req.path !== '/api/health') {
    const databaseAvailable = await persistence.checkAvailability();
    if (!databaseAvailable) {
      return res.status(503).json({
        error: 'Database is unavailable. Configure PostgreSQL and retry the request.'
      });
    }
  }
  return next();
});

const telemetry = [];
const alerts = [];
const incidents = [];
const scenarioRuns = [];
const scenarioRunTelemetry = [];
const predictions = [];
const remediationRecords = [];
const auditLogs = [];
let activeEvaluationId = null;
let scenarioPipelineActive = false;

const RCA_EXPLANATION_WEIGHTS = {
  severity: 0.25,
  timing: 0.25,
  dependency: 0.30,
  upstreamPenalty: 0.40
};

const rules = {
  cpu_usage: {
    limit: 85,
    alertType: 'high_cpu',
    title: 'High CPU',
    remediation: 'Restart or scale the affected service'
  },
  memory_usage: {
    limit: 85,
    alertType: 'high_memory',
    title: 'High Memory',
    remediation: 'Restart service or increase memory capacity'
  },
  latency_ms: {
    limit: 500,
    alertType: 'high_latency',
    title: 'High Latency',
    remediation: 'Inspect network path and dependent services'
  },
  packet_loss: {
    limit: 5,
    alertType: 'packet_loss',
    title: 'Packet Loss',
    remediation: 'Inspect network link and routing configuration'
  },
  database_unavailable: {
    limit: 1,
    alertType: 'database_unavailable',
    title: 'Database Unavailable',
    remediation: 'Restore database availability in the simulator'
  },
  service_crash: {
    limit: 1,
    alertType: 'service_crash',
    title: 'Service Crash',
    remediation: 'Restart the affected service in the simulator'
  }
};

/*
 * Scenario-specific remedies.
 * These describe simulated changes only; they do not operate on real services.
 */
const scenarioRemedies = {
  cpu_saturation: {
    action: 'Simulate scaling the API Gateway',
    targetMetric: 'cpu_usage',
    recoveryValue: 55,
    recoveryLimit: 85,
    recoveryService: 'api-gateway'
  },
  memory_pressure: {
    action: 'Simulate restarting the Order Service',
    targetMetric: 'memory_usage',
    recoveryValue: 55,
    recoveryLimit: 85,
    recoveryService: 'order-service'
  },
  database_slowdown: {
    action: 'Simulate restoring database availability and normal latency',
    targetMetric: 'latency_ms',
    recoveryValue: 150,
    recoveryLimit: 500,
    recoveryService: 'database-service'
  },
  packet_loss: {
    action: 'Simulate restoring the network link',
    targetMetric: 'packet_loss',
    recoveryValue: 0.5,
    recoveryLimit: 5,
    recoveryService: 'network-link'
  },
  service_crash: {
    action: 'Simulate restarting the Payment Service',
    targetMetric: 'service_crash',
    recoveryValue: 0,
    recoveryLimit: 0,
    recoveryService: 'payment-service'
  },
  database_connection_exhaustion: {
    action: 'Simulate restoring the database connection pool',
    targetMetric: 'latency_ms',
    recoveryValue: 150,
    recoveryLimit: 500,
    recoveryService: 'database-service'
  },
  auth_cpu_saturation: {
    action: 'Simulate scaling the Authentication Service',
    targetMetric: 'cpu_usage',
    recoveryValue: 55,
    recoveryLimit: 85,
    recoveryService: 'authentication-service'
  },
  frontend_error_spike: {
    action: 'Simulate restoring normal Frontend error rates',
    targetMetric: 'error_rate',
    recoveryValue: 0.5,
    recoveryLimit: 5,
    recoveryService: 'frontend'
  },
  payment_latency: {
    action: 'Simulate restoring normal Payment Service latency',
    targetMetric: 'latency_ms',
    recoveryValue: 150,
    recoveryLimit: 500,
    recoveryService: 'payment-service'
  },
  hidden_network_packet_loss: {
    action: 'Simulate restoring the network link',
    targetMetric: 'packet_loss',
    recoveryValue: 0.5,
    recoveryLimit: 5,
    recoveryService: 'network-link'
  },
  order_error_storm: {
    action: 'Simulate restoring normal Order Service error rates',
    targetMetric: 'error_rate',
    recoveryValue: 0.5,
    recoveryLimit: 5,
    recoveryService: 'order-service'
  }
};

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getScenarioTelemetryWithSeed(scenario, random) {
  const profile = scenario.generatorProfile;

  return scenario.telemetry.map((item) => {
    let delaySeconds = item.delaySeconds;
    let metricValue = item.metric_value;

    if (profile) {
      const timingRange =
        profile.timingJitterSeconds?.[item.service];

      if (timingRange) {
        const jitter = randomBetween(
          random,
          timingRange[0],
          timingRange[1]
        );

        delaySeconds = Math.max(
          0,
          Math.round(item.delaySeconds + jitter)
        );
      }

      const severityRange =
        profile.severityMultiplierRange?.[item.service];

      if (
        severityRange &&
        typeof metricValue === 'number'
      ) {
        const multiplier = randomBetween(
          random,
          severityRange[0],
          severityRange[1]
        );

        metricValue = Number(
          (metricValue * multiplier).toFixed(2)
        );
      }
    }

    return {
      ...item,
      delaySeconds,
      metric_value: metricValue
    };
  });
}

function expandRcaCandidates(detectorTelemetry, generatedTelemetry, maxDepth = 2) {
  const candidateReasons = new Map();

  for (const item of detectorTelemetry) {
    if (!item?.service) continue;
    candidateReasons.set(String(item.service), {
      service: String(item.service),
      reasons: ['detector-flagged']
    });
  }

  const flaggedServices = [...candidateReasons.keys()];
  const queue = flaggedServices.map((service) => ({ service, depth: 0 }));

  while (queue.length > 0) {
    const current = queue.shift();
    if (current.depth >= maxDepth) continue;

    for (const upstream of getDirectDependencies(current.service)) {
      const depth = current.depth + 1;
      const existing = candidateReasons.get(String(upstream));
      const reason = depth === 1
        ? 'direct-upstream-of-detector-flag'
        : 'indirect-upstream-of-detector-flag';

      if (!existing) {
        candidateReasons.set(String(upstream), {
          service: String(upstream),
          reasons: [reason]
        });
      } else if (!existing.reasons.includes(reason)) {
        existing.reasons.push(reason);
      }

      queue.push({ service: upstream, depth });
    }
  }

  const expanded = detectorTelemetry.map((item) => ({
    ...item,
    candidateIncludedReason: 'detector-flagged'
  }));

  for (const [service, candidate] of candidateReasons.entries()) {
    if (candidate.reasons.includes('detector-flagged')) continue;

    const supportingSamples = generatedTelemetry
      .filter((item) =>
        item.service === service &&
        Number.isFinite(Number(item.metric_value ?? item.metricValue)) &&
        Number.isFinite(new Date(item.timestamp).getTime())
      )
      .sort((first, second) =>
        new Date(second.timestamp).getTime() -
        new Date(first.timestamp).getTime()
      );

    if (supportingSamples.length === 0) continue;

    const template = supportingSamples[0];
    const {
      groundTruthRootCause,
      isInjectedFault,
      ...syntheticTemplate
    } = template;
    expanded.push({
      ...syntheticTemplate,
      id: `dependency-candidate-${service}`,
      isAnomaly: false,
      isDependencyCandidate: true,
      candidateIncludedReason: candidate.reasons.join(', '),
      severity: 'info',
      detectedSeverity: 'info',
      detectedSeverityScore: 0.25,
      zScoreSeverity: 'info',
      anomalyScore: 0.25
    });
  }

  return {
    telemetry: expanded,
    candidateSet: [...candidateReasons.entries()].map(([service, candidate]) => ({
      service,
      included: true,
      reasons: candidate.reasons
    }))
  };
}

function getFirstAnomalyTimes(rcaTelemetry) {
  const firstTimes = {};

  rcaTelemetry.forEach((item) => {
    const timestamp = new Date(item.timestamp).getTime();

    if (
      Number.isFinite(timestamp) &&
      (
        firstTimes[item.service] === undefined ||
        timestamp < firstTimes[item.service]
      )
    ) {
      firstTimes[item.service] = timestamp;
    }
  });

  return firstTimes;
}

function getSeverityByService(rcaTelemetry) {
  const severityByService = {};

  rcaTelemetry.forEach((item) => {
    const detectedScore = Number(
      item.zScoreSeverity ??
      item.detectedSeverityScore ??
      item.severityScore ??
      item.anomalyScore ??
      0
    );

    const metricValue = Number(
      item.metric_value ??
      item.metricValue ??
      0
    );

    const severity = Number.isFinite(detectedScore) &&
      detectedScore > 0
      ? detectedScore
      : metricValue;

    if (
      severityByService[item.service] === undefined ||
      severity > severityByService[item.service]
    ) {
      severityByService[item.service] = severity;
    }
  });

  return severityByService;
}

function getDependencyScore(service) {
  const dependents = getAllDependents(service);

  if (!dependents || dependents.length === 0) {
    return 0;
  }

  return Number(
    Math.min(dependents.length / 4, 1).toFixed(4)
  );
}

function createCandidateScoreBreakdown(
  rcaTelemetry,
  dependencyRca
) {
  const firstTimes = getFirstAnomalyTimes(rcaTelemetry);
  const severityByService = getSeverityByService(rcaTelemetry);
  const services = Object.keys(firstTimes);

  if (services.length === 0) {
    return [];
  }

  const allTimes = Object.values(firstTimes);
  const earliestTime = Math.min(...allTimes);
  const latestTime = Math.max(...allTimes);

  const allSeverities = Object.values(severityByService);
  const maximumSeverity = Math.max(...allSeverities, 1);

  const dependencyRankMap = new Map(
    (dependencyRca.rankedCandidates || []).map(
      (item) => [item.service, item]
    )
  );

  const candidates = services.map((service) => {
    const firstAnomalyTimestamp = firstTimes[service];
    const rawSeverity = Number(severityByService[service] || 0);

    const severityScore = Number(
      clamp(
        Number.isFinite(rawSeverity)
          ? rawSeverity / maximumSeverity
          : 0,
        0,
        1
      ).toFixed(4)
    );

    const timingScore =
      latestTime === earliestTime
        ? 1
        : Number(
            (
              1 -
              (
                (firstAnomalyTimestamp - earliestTime) /
                (latestTime - earliestTime)
              )
            ).toFixed(4)
          );

    const dependencyScore = getDependencyScore(service);
    const dependencyCandidate = dependencyRankMap.get(service);
    const upstreamPenalty = Number(
      dependencyCandidate?.upstreamPenalty || 0
    );

    const baseScore =
      RCA_EXPLANATION_WEIGHTS.severity * severityScore +
      RCA_EXPLANATION_WEIGHTS.timing * timingScore +
      RCA_EXPLANATION_WEIGHTS.dependency * dependencyScore;

    const finalScore =
      baseScore -
      RCA_EXPLANATION_WEIGHTS.upstreamPenalty * upstreamPenalty;

    return {
      service,
      firstAnomalyTime: new Date(
        firstAnomalyTimestamp
      ).toISOString(),
      rawSeverity: Number(rawSeverity.toFixed(4)),
      severityScore,
      timingScore,
      dependencyScore,
      upstreamPenalty,
      baseScore: Number(baseScore.toFixed(4)),
      finalScore: Number(finalScore.toFixed(4))
    };
  });

  return candidates
    .sort((a, b) => {
      if (b.finalScore !== a.finalScore) {
        return b.finalScore - a.finalScore;
      }

      const timeDifference =
        new Date(a.firstAnomalyTime).getTime() -
        new Date(b.firstAnomalyTime).getTime();

      if (timeDifference !== 0) {
        return timeDifference;
      }

      if (a.upstreamPenalty !== b.upstreamPenalty) {
        return a.upstreamPenalty - b.upstreamPenalty;
      }

      return a.service.localeCompare(b.service);
    })
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1
    }));
}

function getRemedyForScenario(scenario) {
  return scenarioRemedies[scenario.faultType] || {
    action: 'Simulate restarting the affected service',
    targetMetric: 'latency_ms',
    recoveryValue: 150,
    recoveryLimit: 500,
    recoveryService: scenario.rootCause
  };
}

function createRemediationPlan({
  incidentId,
  scenario,
  predictedRootCause
}) {
  const remedy = getRemedyForScenario(scenario);

  return {
    id: crypto.randomUUID(),
    incidentId,
    scenarioId: scenario.id,
    targetService: remedy.recoveryService || predictedRootCause,
    predictedRootCause,
    groundTruthRootCause: scenario.rootCause,
    faultType: scenario.faultType,
    recommendedAction: remedy.action,
    targetMetric: remedy.targetMetric,
    recoveryValue: remedy.recoveryValue,
    recoveryLimit: remedy.recoveryLimit,
    status: 'recommended',
    approvalRequestedAt: null,
    approvedAt: null,
    approvedBy: null,
    executedAt: null,
    recoveryVerifiedAt: null,
    recoveryStatus: 'not_verified'
  };
}

function createRecoveryTelemetry(incident) {
  const remediation = incident.remediation;

  return {
    id: crypto.randomUUID(),
    runId: incident.runId,
    scenarioId: incident.scenarioId,
    timestamp: new Date().toISOString(),
    service: remediation.targetService,
    type: remediation.targetMetric === 'service_crash'
      ? 'event'
      : 'metric',
    metric_name: remediation.targetMetric,
    metric_value: remediation.recoveryValue,
    severity: 'info',
    log_message:
      `Simulated action: ${remediation.recommendedAction}`,
    isRecoveryTelemetry: true,
    groundTruthRootCause: incident.groundTruthRootCause
  };
}

function verifyRecovery(remediation, recoveryTelemetry, preActionValue) {
  const value = Number(recoveryTelemetry.metric_value);
  const validValue = Number.isFinite(value);
  const withinNormalLimit = validValue && value <= remediation.recoveryLimit;
  const improved = !Number.isFinite(preActionValue) ||
    preActionValue <= remediation.recoveryLimit ||
    value < preActionValue;
  const recovered = withinNormalLimit && improved;

  return {
    recovered,
    status: recovered ? 'recovered' : 'not_recovered',
    metric: remediation.targetMetric,
    preActionValue: Number.isFinite(preActionValue) ? preActionValue : null,
    observedValue: value,
    allowedLimit: remediation.recoveryLimit,
    withinNormalLimit,
    improved,
    reason: recovered
      ? 'Simulated post-action metric is within the normal limit and improved or was already within limits'
      : 'Simulated post-action metric did not meet the normal limit and improvement checks'
  };
}

async function getScenarioIncidentContext(incidentId) {
  const stored = persistence.isEnabled()
    ? await persistence.findScenarioIncident(incidentId)
    : null;
  if (stored) {
    return stored;
  }

  const run = [...scenarioRuns].reverse().find(
    (item) => String(item.incident?.id) === String(incidentId)
  );
  return run ? {
    runId: run.run.runId,
    incident: run.incident,
    alerts: run.alerts,
    telemetry: run.telemetry
  } : null;
}

async function getRemediationById(remediationId) {
  const inMemory = remediationRecords.find(
    (item) => item.remediationId === remediationId
  );
  return inMemory || (persistence.isEnabled()
    ? persistence.findRemediation(remediationId)
    : null);
}

async function getRemediationForIncident(incidentId) {
  const inMemory = remediationRecords.find(
    (item) => String(item.incidentId) === String(incidentId)
  );
  return inMemory || (persistence.isEnabled()
    ? persistence.findRemediationByIncident(incidentId)
    : null);
}

function createRemediationAuditEntry(action, details = {}) {
  return {
    auditId: crypto.randomUUID(),
    action,
    occurredAt: new Date().toISOString(),
    details
  };
}

async function recordAuditLog({
  actor = 'system',
  actionType,
  entityType,
  entityId,
  incidentId = null,
  runId = null,
  remediationId = null,
  beforeState = null,
  afterState = null,
  reason = '',
  metadata = {}
}) {
  const entry = {
    auditId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    actor,
    actionType,
    entityType,
    entityId: String(entityId),
    incidentId: incidentId == null ? null : String(incidentId),
    runId: runId == null ? null : String(runId),
    remediationId: remediationId == null ? null : String(remediationId),
    beforeState: beforeState == null ? null : JSON.parse(JSON.stringify(beforeState)),
    afterState: afterState == null ? null : JSON.parse(JSON.stringify(afterState)),
    reason,
    metadata: JSON.parse(JSON.stringify(metadata))
  };
  await persistence.saveAuditLog(entry);
  auditLogs.push(entry);
  return entry;
}

async function persistRemediationChange({
  remediation,
  context,
  auditEntries = [],
  recoveryTelemetry
}) {
  remediation.updatedAt = new Date().toISOString();
  context.incident.remediation = remediation;
  context.incident.remediationStatus = remediation.status;

  const inMemory = remediationRecords.findIndex(
    (item) => item.remediationId === remediation.remediationId
  );
  if (inMemory === -1) {
    remediationRecords.push(remediation);
  } else {
    remediationRecords[inMemory] = remediation;
  }

  const scenarioRun = scenarioRuns.find(
    (item) => item.run.runId === remediation.runId
  );
  if (scenarioRun) {
    scenarioRun.incident = context.incident;
    scenarioRun.alerts = context.alerts;
    scenarioRun.result.incident = context.incident;
    if (recoveryTelemetry) {
      scenarioRun.telemetry.push(recoveryTelemetry);
      scenarioRunTelemetry.push(recoveryTelemetry);
    }
  }

  const incidentSnapshot = incidents.find(
    (item) => String(item.id) === String(remediation.incidentId)
  );
  if (incidentSnapshot) {
    Object.assign(incidentSnapshot, context.incident);
  }

  if (recoveryTelemetry) {
    telemetry.push({
      id: recoveryTelemetry.id,
      runId: remediation.runId,
      incidentId: remediation.incidentId,
      timestamp: recoveryTelemetry.timestamp,
      service: recoveryTelemetry.service,
      type: recoveryTelemetry.type,
      metricName: recoveryTelemetry.metric_name,
      metricValue: recoveryTelemetry.metric_value,
      severity: recoveryTelemetry.severity,
      logMessage: recoveryTelemetry.log_message,
      isRecoveryTelemetry: true
    });
  }

  await persistence.saveRemediationChange({
    remediation,
    incident: context.incident,
    alerts: context.alerts,
    auditEntries,
    recoveryTelemetry
  });
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createRequestError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validateCorrelationSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createRequestError('Correlation settings must be a JSON object');
  }

  const current = getCorrelationSettings();
  const allowedKeys = Object.keys(current);
  const unknownKey = Object.keys(body).find((key) => !allowedKeys.includes(key));
  if (unknownKey) {
    throw createRequestError(`Unknown correlation setting: ${unknownKey}`);
  }

  const settings = { ...current, ...body };
  for (const key of ['incidentWindowSeconds', 'deduplicationWindowSeconds']) {
    if (!Number.isSafeInteger(settings[key]) || settings[key] < 0 || settings[key] > 86400) {
      throw createRequestError(`${key} must be an integer between 0 and 86400`);
    }
  }
  if (!Number.isSafeInteger(settings.maxAlertsPerIncident) ||
      settings.maxAlertsPerIncident < 1 || settings.maxAlertsPerIncident > 10000) {
    throw createRequestError('maxAlertsPerIncident must be an integer between 1 and 10000');
  }
  if (typeof settings.dependencyPathsInfluenceGrouping !== 'boolean') {
    throw createRequestError('dependencyPathsInfluenceGrouping must be a boolean');
  }

  return settings;
}

function parseLimit(value, fallback, maximum) {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw createRequestError('limit must be a positive integer');
  }

  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
    throw createRequestError(`limit must be between 1 and ${maximum}`);
  }

  return limit;
}

function parseTelemetryFilters(query) {
  const filters = { limit: parseLimit(query.limit, 1000, 5000) };

  for (const key of ['runId', 'scenarioId', 'service', 'detector', 'from', 'to']) {
    if (query[key] === undefined) {
      continue;
    }
    if (typeof query[key] !== 'string' || query[key].length === 0) {
      throw createRequestError(`${key} must be a non-empty string`);
    }
    filters[key] = query[key];
  }

  if (filters.runId && !UUID_PATTERN.test(filters.runId)) {
    throw createRequestError('runId must be a UUID');
  }
  if (filters.detector && !['threshold', 'z-score', 'isolation-forest'].includes(filters.detector)) {
    throw createRequestError('detector must be threshold, z-score, or isolation-forest');
  }

  for (const key of ['from', 'to']) {
    if (filters[key] && !Number.isFinite(new Date(filters[key]).getTime())) {
      throw createRequestError(`${key} must be a valid date`);
    }
  }
  if (filters.from && filters.to && new Date(filters.from) > new Date(filters.to)) {
    throw createRequestError('from must be earlier than or equal to to');
  }

  return filters;
}

function telemetryMatchesFilters(item, filters) {
  const timestamp = new Date(item.timestamp || 0).getTime();
  return (!filters.runId || String(item.runId) === filters.runId) &&
    (!filters.scenarioId || item.scenarioId === filters.scenarioId) &&
    (!filters.service || item.service === filters.service) &&
    (!filters.detector || (item.selectedDetector || item.detector) === filters.detector) &&
    (!filters.from || timestamp >= new Date(filters.from).getTime()) &&
    (!filters.to || timestamp <= new Date(filters.to).getTime());
}

function parsePredictionFilters(query) {
  const filters = { limit: parseLimit(query.limit, 100, 1000) };

  for (const key of ['runId', 'service', 'metric', 'from', 'to']) {
    if (query[key] === undefined) {
      continue;
    }
    if (typeof query[key] !== 'string' || query[key].length === 0) {
      throw createRequestError(`${key} must be a non-empty string`);
    }
    filters[key] = query[key];
  }

  if (filters.runId && !UUID_PATTERN.test(filters.runId)) {
    throw createRequestError('runId must be a UUID');
  }
  if (filters.metric && !Object.hasOwn(metricThresholds, filters.metric)) {
    throw createRequestError(`metric must be one of ${Object.keys(metricThresholds).join(', ')}`);
  }
  for (const key of ['from', 'to']) {
    if (filters[key] && !Number.isFinite(new Date(filters[key]).getTime())) {
      throw createRequestError(`${key} must be a valid date`);
    }
  }
  if (filters.from && filters.to && new Date(filters.from) > new Date(filters.to)) {
    throw createRequestError('from must be earlier than or equal to to');
  }

  return filters;
}

function mergeById(persisted, current) {
  const records = new Map((persisted || []).map((item) => [String(item.id), item]));
  (current || []).forEach((item) => records.set(String(item.id), item));
  return [...records.values()];
}

/* Health and read routes */

app.get('/api/health', async (req, res) => {
  if (persistence.isUnavailable()) {
    await persistence.checkAvailability();
  }
  const databaseAvailable = persistence.isEnabled();
  res.status(databaseAvailable || !persistence.isConfigured() ? 200 : 503).json({
    status: databaseAvailable ? 'ok' : 'degraded',
    service: 'dependency-aware-rca-backend',
    storage: databaseAvailable ? 'postgres' : 'memory',
    database: databaseAvailable ? 'connected' : 'unavailable'
  });
});

const AUDIT_ACTION_TYPES = [
  'scenario_run_created',
  'scenario_run_completed',
  'scenario_run_failed',
  'incident_created',
  'rca_ranking_generated',
  'remediation_recommended',
  'remediation_approved',
  'remediation_rejected',
  'remediation_executed',
  'remediation_completed',
  'remediation_failed',
  'recovery_verified'
];

app.get('/api/audit', async (req, res) => {
  const filters = {
    limit: parseLimit(req.query.limit, 50, 500),
    offset: req.query.offset === undefined ? 0 : Number(req.query.offset)
  };
  if (!Number.isSafeInteger(filters.offset) || filters.offset < 0 || filters.offset > 100000) {
    throw createRequestError('offset must be an integer between 0 and 100000');
  }

  for (const key of ['incidentId', 'runId', 'remediationId', 'actionType', 'from', 'to']) {
    if (req.query[key] === undefined) {
      continue;
    }
    if (typeof req.query[key] !== 'string' || req.query[key].length === 0) {
      throw createRequestError(`${key} must be a non-empty string`);
    }
    filters[key] = req.query[key];
  }
  if (filters.runId && !UUID_PATTERN.test(filters.runId)) {
    throw createRequestError('runId must be a UUID');
  }
  if (filters.remediationId && !UUID_PATTERN.test(filters.remediationId)) {
    throw createRequestError('remediationId must be a UUID');
  }
  if (filters.actionType && !AUDIT_ACTION_TYPES.includes(filters.actionType)) {
    throw createRequestError(`actionType must be one of ${AUDIT_ACTION_TYPES.join(', ')}`);
  }
  for (const key of ['from', 'to']) {
    if (filters[key] && !Number.isFinite(new Date(filters[key]).getTime())) {
      throw createRequestError(`${key} must be a valid date`);
    }
  }
  if (filters.from && filters.to && new Date(filters.from) > new Date(filters.to)) {
    throw createRequestError('from must be earlier than or equal to to');
  }

  if (persistence.isEnabled()) {
    const results = await persistence.listAuditLogs({
      ...filters,
      limit: filters.limit + 1
    });
    return res.json({
      entries: results.slice(0, filters.limit),
      limit: filters.limit,
      offset: filters.offset,
      hasMore: results.length > filters.limit
    });
  }
  const from = filters.from ? new Date(filters.from).getTime() : null;
  const to = filters.to ? new Date(filters.to).getTime() : null;
  const incidentRunId = filters.incidentId
    ? [...scenarioRuns].reverse().find(
        (run) => String(run.incident?.id) === filters.incidentId
      )?.run.runId
    : null;
  const filtered = auditLogs.filter((entry) =>
    (!filters.incidentId || entry.incidentId === filters.incidentId ||
      (incidentRunId && entry.runId === incidentRunId)) &&
    (!filters.runId || entry.runId === filters.runId) &&
    (!filters.remediationId || entry.remediationId === filters.remediationId) &&
    (!filters.actionType || entry.actionType === filters.actionType) &&
    (from === null || new Date(entry.timestamp).getTime() >= from) &&
    (to === null || new Date(entry.timestamp).getTime() <= to)
  ).sort((first, second) =>
    new Date(second.timestamp).getTime() - new Date(first.timestamp).getTime() ||
    second.auditId.localeCompare(first.auditId)
  );
  const page = filtered.slice(filters.offset, filters.offset + filters.limit + 1);
  res.json({
    entries: page.slice(0, filters.limit),
    limit: filters.limit,
    offset: filters.offset,
    hasMore: page.length > filters.limit
  });
});

app.post('/api/audit', (req, res) => {
  res.status(405).json({
    error: 'Audit entries are created by internal system operations only'
  });
});

app.get('/api/correlation/settings', (req, res) => {
  res.json(getCorrelationSettings());
});

app.put('/api/correlation/settings', (req, res) => {
  const settings = validateCorrelationSettings(req.body);
  res.json(setCorrelationSettings(settings));
});

app.get('/api/telemetry', async (req, res) => {
  const filters = parseTelemetryFilters(req.query);
  const scenarioRecords = persistence.isEnabled()
    ? await persistence.listScenarioTelemetry(filters)
    : scenarioRunTelemetry;
  const records = [
    ...telemetry.filter((item) => telemetryMatchesFilters(item, filters)),
    ...scenarioRecords.filter((item) => telemetryMatchesFilters(item, filters))
  ];

  res.json(records.slice(0, filters.limit));
});

app.get('/api/alerts', async (req, res) => {
  const snapshots = persistence.isEnabled()
    ? await persistence.loadSnapshots()
    : { alerts: [] };
  res.json(mergeById(snapshots.alerts, alerts));
});

app.get('/api/incidents', async (req, res) => {
  const snapshots = persistence.isEnabled()
    ? await persistence.loadSnapshots()
    : { incidents: [] };
  res.json(mergeById(snapshots.incidents, incidents));
});

app.get('/api/runs', async (req, res) => {
  const limit = parseLimit(req.query.limit, 50, 500);
  if (persistence.isEnabled()) {
    return res.json(await persistence.listScenarioRuns(limit));
  }

  res.json(scenarioRuns
    .map(({ run }) => run)
    .sort((first, second) => new Date(second.startedAt) - new Date(first.startedAt))
    .slice(0, limit));
});

app.get('/api/runs/:runId', async (req, res) => {
  const { runId } = req.params;
  if (!UUID_PATTERN.test(runId)) {
    return res.status(400).json({ error: 'runId must be a UUID' });
  }

  const storedRun = persistence.isEnabled()
    ? await persistence.getScenarioRun(runId)
    : (() => {
        const match = scenarioRuns.find((item) => item.run.runId === runId);
        return match && {
          ...match.result,
          run: match.run,
          incident: match.incident,
          alerts: match.alerts,
          telemetryRecords: match.telemetry,
          rcaRanking: match.incident?.rca?.dependencyAware?.ranking || []
        };
      })();

  if (!storedRun) {
    return res.status(404).json({ error: 'Scenario run not found' });
  }

  res.json(storedRun);
});

app.get('/api/predictions', async (req, res) => {
  const filters = parsePredictionFilters(req.query);
  if (persistence.isEnabled()) {
    return res.json(await persistence.listPredictions(filters));
  }

  const from = filters.from ? new Date(filters.from).getTime() : null;
  const to = filters.to ? new Date(filters.to).getTime() : null;
  const filtered = predictions.filter((prediction) => {
    const generatedAt = new Date(prediction.generatedAt).getTime();
    return (!filters.runId || prediction.runId === filters.runId) &&
      (!filters.service || prediction.service === filters.service) &&
      (!filters.metric || prediction.metric === filters.metric) &&
      (from === null || generatedAt >= from) &&
      (to === null || generatedAt <= to);
  });
  res.json(filtered.slice(0, filters.limit));
});

app.post('/api/predictions', async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Request body must be a JSON object' });
  }

  const { runId, service, metric } = req.body;
  if (typeof runId !== 'string' || !UUID_PATTERN.test(runId)) {
    return res.status(400).json({ error: 'runId must be a UUID' });
  }
  if (typeof service !== 'string' || service.length === 0) {
    return res.status(400).json({ error: 'service must be a non-empty string' });
  }
  if (typeof metric !== 'string' || !Object.hasOwn(metricThresholds, metric)) {
    return res.status(400).json({
      error: `metric must be one of ${Object.keys(metricThresholds).join(', ')}`
    });
  }

  const storedRun = persistence.isEnabled()
    ? await persistence.getScenarioRun(runId)
    : (() => {
        const match = scenarioRuns.find((item) => item.run.runId === runId);
        return match && {
          run: match.run,
          incident: match.incident,
          telemetryRecords: match.telemetry
        };
      })();
  if (!storedRun) {
    return res.status(404).json({ error: 'Scenario run not found' });
  }

  let prediction;
  try {
    prediction = calculatePrediction({
      runId,
      incidentId: storedRun.run?.incidentId ?? storedRun.incident?.id,
      service,
      metric,
      telemetry: storedRun.telemetryRecords || []
    });
  } catch (error) {
    return res.status(422).json({ error: error.message });
  }

  await persistence.savePrediction(prediction);
  predictions.push(prediction);
  res.status(201).json(prediction);
});

app.get('/api/topology', (req, res) => {
  res.json({ components, dependencies });
});

app.get('/api/topology/:componentId/dependents', (req, res) => {
  const componentExists = components.some(
    (component) => component.id === req.params.componentId
  );

  if (!componentExists) {
    return res.status(404).json({
      error: 'Component not found'
    });
  }

  res.json({
    component: req.params.componentId,
    allDependents: getAllDependents(req.params.componentId)
  });
});

app.get('/api/scenarios', (req, res) => {
  res.json(
    scenarios.map((scenario) => ({
      id: scenario.id,
      name: scenario.name,
      rootCause: scenario.rootCause,
      faultType: scenario.faultType,
      durationSeconds: scenario.durationSeconds,
      expectedPropagation: scenario.expectedPropagation
    }))
  );
});

app.get('/api/scenarios/:scenarioId', (req, res) => {
  const scenario = getScenario(req.params.scenarioId);

  if (!scenario) {
    return res.status(404).json({
      error: 'Scenario not found'
    });
  }

  res.json(scenario);
});

/* Manual telemetry route used by the existing dashboard */

app.post('/api/telemetry', (req, res) => {
  const metricName =
    req.body.metric_name || 'cpu_usage';

  const metricValue = Number(req.body.metric_value ?? 0);

  if (!Number.isFinite(metricValue)) {
    return res.status(400).json({
      error: 'metric_value must be a number'
    });
  }

  const item = {
    id: telemetry.length + 1,
    timestamp: new Date().toISOString(),
    service: req.body.service || 'demo-service',
    type: req.body.type || 'metric',
    metricName,
    metricValue,
    severity: req.body.severity || 'info',
    logMessage: req.body.log_message || ''
  };

  telemetry.push(item);

  const rule = rules[metricName];
  const isAnomaly = rule && metricValue >= rule.limit;

  if (isAnomaly) {
    const severity = metricValue >= rule.limit + 10
      ? 'critical'
      : 'warning';

    recordAlert({
      rawAlert: {
        telemetryId: item.id,
        timestamp: item.timestamp,
        service: item.service,
        alertType: rule.alertType,
        metricName,
        metricValue,
        severity,
        recommendedAction: rule.remediation,
        status: 'open',
        evidence: item
      },
      alerts,
      incidents
    });
  }

  res.status(201).json(item);
});

app.patch('/api/incidents/:id/resolve', (req, res) => {
  const incident = incidents.find(
    (item) => item.id === Number(req.params.id)
  );

  if (!incident) {
    return res.status(404).json({
      error: 'Incident not found'
    });
  }

  incident.status = 'resolved';
  incident.resolvedAt = new Date().toISOString();

  const linkedAlertIds = new Set(
    (incident.alertIds || []).map(String)
  );
  const relatedAlerts = alerts.filter((alert) =>
    alert.status === 'open' && (
      linkedAlertIds.size > 0
        ? linkedAlertIds.has(String(alert.id))
        : alert.service === incident.rootCauseService
    )
  );

  relatedAlerts.forEach((alert) => {
    alert.status = 'resolved';
  });

  res.json({
    message: 'Incident resolved successfully',
    incident
  });
});

/* Existing generic manual-remediation routes */

app.post('/api/remediation/:id/request', (req, res) => {
  const incident = incidents.find(
    (item) => item.id === Number(req.params.id)
  );

  if (!incident) {
    return res.status(404).json({
      error: 'Incident not found'
    });
  }

  incident.remediationStatus = 'pending_approval';
  incident.approvalRequestedAt = new Date().toISOString();

  res.json({
    message: 'Approval requested',
    incident
  });
});

app.post('/api/remediation/:id/approve', (req, res) => {
  const incident = incidents.find(
    (item) => item.id === Number(req.params.id)
  );

  if (!incident) {
    return res.status(404).json({
      error: 'Incident not found'
    });
  }

  if (incident.remediationStatus !== 'pending_approval') {
    return res.status(400).json({
      error: 'Request approval before approving remediation'
    });
  }

  incident.remediationStatus = 'approved';
  incident.approvedBy = req.body.approved_by || 'operator';
  incident.approvedAt = new Date().toISOString();

  res.json({
    message: 'Remediation approved',
    incident
  });
});

app.post('/api/remediation/:id/execute', (req, res) => {
  const incident = incidents.find(
    (item) => item.id === Number(req.params.id)
  );

  if (!incident) {
    return res.status(404).json({
      error: 'Incident not found'
    });
  }

  if (incident.remediationStatus !== 'approved') {
    return res.status(400).json({
      error: 'Remediation must be approved before execution'
    });
  }

  incident.remediationStatus = 'executed';
  incident.executedAt = new Date().toISOString();
  incident.executionResult = 'simulated_success';

  res.json({
    message: 'Simulated remediation executed successfully',
    incident
  });
});

/* Scenario-run endpoint */

async function handleScenarioRun(req, res) {
  const scenario = getScenario(req.params.scenarioId);

  if (!scenario) {
    return res.status(404).json({
      error: 'Scenario not found'
    });
  }

  if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body))) {
    return res.status(400).json({ error: 'Request body must be a JSON object' });
  }

  if (req.body?.detector != null && !['threshold', 'z-score', 'isolation-forest'].includes(req.body.detector)) {
    return res.status(400).json({ error: 'detector must be threshold, z-score, or isolation-forest' });
  }

  const selectedDetector = req.body?.detector || 'threshold';

  if (req.body?.seed !== undefined && !Number.isFinite(Number(req.body.seed))) {
    return res.status(400).json({ error: 'seed must be a finite number' });
  }

  const requestedSeed = Number(req.body?.seed);
  const seed = Number.isFinite(requestedSeed)
    ? requestedSeed
    : scenario.defaultSeed || DEFAULT_EXPERIMENT_SEED;

  const random = createSeededRandom(seed);

  const requestedStart = req.body?.startedAt
    ? new Date(req.body.startedAt)
    : new Date('2026-10-04T09:00:00.000Z');

  if (!Number.isFinite(requestedStart.getTime())) {
    return res.status(400).json({
      error: 'startedAt must be a valid date'
    });
  }

  const startedAt = requestedStart;
  const runId = crypto.randomUUID();
  req.auditRunId = runId;
  await recordAuditLog({
    actionType: 'scenario_run_created',
    entityType: 'scenario_run',
    entityId: runId,
    runId,
    afterState: { status: 'running', scenarioId: scenario.id },
    reason: `Scenario run ${scenario.id} started`,
    metadata: { scenarioId: scenario.id, detector: selectedDetector }
  });

  const normalTelemetry = createNormalTelemetry({
    runId,
    scenarioId: scenario.id,
    startedAt,
    groundTruthRootCause: scenario.rootCause
  });

  const seededScenarioTelemetry =
    getScenarioTelemetryWithSeed(scenario, random);

  const generatedTelemetry = seededScenarioTelemetry.map((item) => ({
    id: crypto.randomUUID(),
    runId,
    scenarioId: scenario.id,
    timestamp: new Date(
      startedAt.getTime() + item.delaySeconds * 1000
    ).toISOString(),
    service: item.service,
    type: item.type,
    metric_name: item.metric_name,
    metric_value: item.metric_value,
    severity: item.severity || 'warning',
    log_message: item.log_message || null,
    isInjectedFault: item.service === scenario.rootCause,
    groundTruthRootCause: scenario.rootCause
  }));

  const detectedAnomalyTelemetry =
    detectAnomalies(generatedTelemetry);

  const baselineStatistics =
    buildBaselineStatistics(normalTelemetry);

  const zScoreTelemetry = detectZScoreAnomalies(
    generatedTelemetry,
    baselineStatistics
  );
  const allThresholdTelemetry = detectAnomalies([
    ...normalTelemetry,
    ...generatedTelemetry
  ]);
  const isolationForestResult = detectIsolationForestAnomalies({
    normalTelemetry,
    generatedTelemetry: [...normalTelemetry, ...generatedTelemetry],
    thresholdTelemetry: allThresholdTelemetry,
    random
  });
  const isolationForestById = new Map(
    isolationForestResult.telemetry.map((item) => [String(item.id), item])
  );
  const isolationForestNormalTelemetry = normalTelemetry.map((item) =>
    isolationForestById.get(String(item.id)) || item
  );
  const isolationForestTelemetry = generatedTelemetry.map((item) =>
    isolationForestById.get(String(item.id)) || item
  );

  const thresholdRcaTelemetry =
    detectedAnomalyTelemetry
      .filter((item) => item.isAnomaly)
      .map((item) => ({
        ...item,
        severity: item.detectedSeverity,
        selectedDetector: 'threshold'
      }));

  const zScoreRcaTelemetry =
  zScoreTelemetry
    .filter((item) => {
      const severity = String(
        item.zScoreSeverity || 'info'
      ).toLowerCase();

      return severity === 'warning' || severity === 'critical';
    })
    .map((item) => ({
      ...item,
      isAnomaly: true,
      severity: item.zScoreSeverity,
      selectedDetector: 'z-score'
    }));

  const isolationForestRcaTelemetry = isolationForestTelemetry
    .filter((item) => item.isolationForestAnomaly)
    .map((item) => ({
      ...item,
      isAnomaly: true,
      severity: item.isolationForestSeverity,
      selectedDetector: 'isolation-forest'
    }));

  const selectedRcaTelemetry =
    selectedDetector === 'z-score'
      ? zScoreRcaTelemetry
      : selectedDetector === 'isolation-forest'
        ? isolationForestRcaTelemetry
        : thresholdRcaTelemetry;

  const detectorRcaTelemetry = selectedRcaTelemetry.map((item) => {
    const {
      groundTruthRootCause,
      isInjectedFault,
      ...scoringTelemetry
    } = item;

    return scoringTelemetry;
  });

  const expandedCandidates = expandRcaCandidates(
    detectorRcaTelemetry,
    generatedTelemetry,
    2
  );
  const rcaTelemetry = expandedCandidates.telemetry;
  const rcaCandidateSet = expandedCandidates.candidateSet;

  const diagnosisLatencyMsByMethod = {};
  let diagnosisStartedAt = performance.now();
  const severityRca = calculateSeverityRca(rcaTelemetry);
  diagnosisLatencyMsByMethod['severity-only'] = Number(
    (performance.now() - diagnosisStartedAt).toFixed(3)
  );
  diagnosisStartedAt = performance.now();
  const timingRca = calculateTimingRca(rcaTelemetry);
  diagnosisLatencyMsByMethod['severity-plus-timing'] = Number(
    (performance.now() - diagnosisStartedAt).toFixed(3)
  );
  diagnosisStartedAt = performance.now();
  const dependencyRca = calculateDependencyAwareRca(rcaTelemetry);
  diagnosisLatencyMsByMethod['severity-timing-dependency'] = Number(
    (performance.now() - diagnosisStartedAt).toFixed(3)
  );

  const candidateScoreBreakdown =
    createCandidateScoreBreakdown(
      rcaTelemetry,
      dependencyRca
    );

  const experimentConfig =
    getScenarioExperimentConfig(scenario.id, seed);

  const incident = {
    id: crypto.randomUUID(),
    runId,
    scenarioId: scenario.id,
    selectedDetector,
    title: scenario.name,
    rootCause: dependencyRca.predictedRootCause || null,
    faultType: scenario.faultType,
    status: 'open',
    createdAt: startedAt.toISOString(),
    groundTruthRootCause: scenario.rootCause,
    affectedServices: [
      scenario.rootCause,
      ...scenario.expectedPropagation
    ],
    evaluation: {
      isEvaluationRun: true,
      groundTruthRootCause: scenario.rootCause,
      scenarioId: scenario.id
    },
    rca: {
      baseline: severityRca,
      timingAware: timingRca,
      dependencyAware: dependencyRca
    },
    telemetry: rcaTelemetry,
    baselineTelemetry: normalTelemetry,
    anomalyTelemetry: detectedAnomalyTelemetry,
    seed,
    experimentConfig,
    candidateScoreBreakdown,
    remediationStatus: 'recommended',
    remediation: null,
    recoveryVerification: null,
    resolvedAt: null
  };

  incident.remediation = createRemediationPlan({
    incidentId: incident.id,
    scenario,
    predictedRootCause: dependencyRca.predictedRootCause || null
  });

  const detectorEvaluation = evaluateAnomalyDetection({
    detector: selectedDetector,
    normalTelemetry,
    generatedTelemetry,
    thresholdTelemetry: detectedAnomalyTelemetry,
    zScoreTelemetry,
    isolationForestTelemetry,
    isolationForestNormalTelemetry,
    faultStartTime: startedAt.toISOString()
  });

  let correlatedIncident = incident;
  const runAlertIds = new Set();
  detectorRcaTelemetry.forEach((item) => {
    const metricName = item.metric_name || item.metricName;

    const { alert, incident: alertIncident } = recordAlert({
      rawAlert: {
        ...item,
        alertType: rules[metricName]?.alertType || metricName,
        metricName,
        metricValue: item.metric_value ?? item.metricValue,
        source: 'scenario',
        status: 'open'
      },
      alerts,
      incidents,
      preferredIncident: incident
    });
    runAlertIds.add(String(alert.id));
    correlatedIncident = alertIncident;
  });

  const runAlerts = alerts.filter((alert) => runAlertIds.has(String(alert.id)));
  const rawAlertCount = rcaTelemetry.length;
  const groupedIncidentCount = new Set(
    runAlerts.map((alert) => String(alert.incidentId))
  ).size;
  const alertCorrelationMetrics = {
    rawAlertCount,
    groupedIncidentCount,
    alertReductionRatio: rawAlertCount === 0
      ? 0
      : Number((1 - groupedIncidentCount / rawAlertCount).toFixed(4))
  };
  const alertCountsByIncident = new Map();
  runAlerts.forEach((alert) => {
    const key = String(alert.incidentId);
    alertCountsByIncident.set(key, (alertCountsByIncident.get(key) || 0) + 1);
  });
  const primaryIncidentId = [...alertCountsByIncident.entries()]
    .sort((first, second) => second[1] - first[1])[0]?.[0];
  const linkedIncident = incidents.find(
    (item) => String(item.id) === primaryIncidentId
  ) || correlatedIncident;
  if (!incidents.includes(linkedIncident)) {
    incidents.push(linkedIncident);
  }

  const runEvidence = runAlerts
    .filter((alert) => String(alert.incidentId) === String(linkedIncident.id))
    .flatMap((alert) => (alert.evidence || [])
      .filter((item) => item.runId === runId)
      .map((evidence) => ({ alertId: alert.id, evidence })));
  const runIncident = {
    ...incident,
    id: linkedIncident.id,
    status: linkedIncident.status || incident.status,
    startedAt: linkedIncident.startedAt || linkedIncident.createdAt ||
      incident.startedAt || incident.createdAt,
    createdAt: linkedIncident.createdAt || linkedIncident.startedAt || incident.createdAt,
    latestAlertAt: linkedIncident.latestAlertAt || linkedIncident.lastSeenAt || null,
    lastSeenAt: linkedIncident.latestAlertAt || linkedIncident.lastSeenAt || null,
    rawAlertCount: linkedIncident.rawAlertCount ?? runEvidence.length,
    groupedAlertCount: linkedIncident.groupedAlertCount ?? runEvidence.length,
    duplicateSuppressedCount: linkedIncident.duplicateSuppressedCount ?? 0,
    correlationWindowSeconds: linkedIncident.correlationWindowSeconds ??
      getCorrelationSettings().incidentWindowSeconds,
    deduplicationWindowSeconds: getCorrelationSettings().deduplicationWindowSeconds,
    maxAlertsPerIncident: getCorrelationSettings().maxAlertsPerIncident,
    dependencyPathsInfluenceGrouping:
      getCorrelationSettings().dependencyPathsInfluenceGrouping,
    correlatedServices: linkedIncident.correlatedServices || [...new Set(
      runEvidence.map((item) => item.evidence.service).filter(Boolean)
    )],
    alertIds: [...new Set(runEvidence.map((item) => item.alertId))],
    alertEvidence: runEvidence,
    affectedServices: [...new Set(
      runEvidence.map((item) => item.evidence.service).filter(Boolean)
    )]
  };
  diagnosisStartedAt = performance.now();
  incident.rca.fullRca = calculateFullRca(rcaTelemetry, runIncident);
  diagnosisLatencyMsByMethod['full-rca'] = Number(
    (performance.now() - diagnosisStartedAt).toFixed(3)
  );
  runIncident.rca = incident.rca;
  const evaluation = evaluateRcaResult({ incident: runIncident });
  if (runIncident.remediation) {
    runIncident.remediation = {
      ...runIncident.remediation,
      incidentId: runIncident.id
    };
  }

  const responseData = {
    message: 'Scenario executed successfully',
    runId,
    seed,
    selectedDetector,
    experimentConfig,
    rcaConfiguration: {
      weights: RCA_EXPLANATION_WEIGHTS,
      dependencyGraphUsedForRca: true,
      candidateExpansionDepth: 2,
      candidateSet: rcaCandidateSet,
      candidateSetRule:
        'selected-detector flags plus direct and indirect upstream dependencies up to depth 2',
      hiddenGeneratorParameters: Boolean(
        scenario.generatorProfile?.hiddenPropagationSettings
      ),
      tieBreakingRule:
        'finalScore descending, firstAnomalyTime ascending, upstreamPenalty ascending, service ascending'
    },
    candidateScoreBreakdown,
    scenario: {
      id: scenario.id,
      name: scenario.name,
      faultType: scenario.faultType,
      groundTruthRootCause: scenario.rootCause
    },
    telemetry: [
      ...normalTelemetry,
      ...generatedTelemetry
    ],
    normalTelemetry,
    anomalyTelemetry: detectedAnomalyTelemetry,
    zScoreTelemetry,
    isolationForestTelemetry,
    isolationForestWarnings: isolationForestResult.warnings,
    isolationForestTraining: isolationForestResult.training,
    baselineStatistics,
    rcaTelemetry,
    incident: runIncident,
    evaluation,
    detectorEvaluation,
    diagnosisLatencyMsByMethod,
    alertCorrelationMetrics
  };
  const completedAt = new Date().toISOString();
  const runSummary = {
    runId,
    scenarioId: scenario.id,
    scenario: scenario.name,
    detector: selectedDetector,
    seed,
    startedAt: startedAt.toISOString(),
    completedAt,
    incidentId: runIncident.id,
    status: 'completed'
  };
  const thresholdById = new Map(
    detectedAnomalyTelemetry.map((item) => [String(item.id), item])
  );
  const zScoreById = new Map(
    zScoreTelemetry.map((item) => [String(item.id), item])
  );
  const isolationForestNormalById = new Map(
    isolationForestNormalTelemetry.map((item) => [String(item.id), item])
  );
  const isolationForestByGeneratedId = new Map(
    isolationForestTelemetry.map((item) => [String(item.id), item])
  );
  const persistedTelemetry = [
    ...normalTelemetry.map((item) => ({
      ...item,
      ...(isolationForestNormalById.get(String(item.id)) || {}),
      detector: selectedDetector,
      selectedDetector
    })),
    ...generatedTelemetry.map((item) => {
      const thresholdItem = thresholdById.get(String(item.id)) || {};
      const zScoreItem = zScoreById.get(String(item.id)) || {};
      const isolationForestItem = isolationForestByGeneratedId.get(String(item.id)) || {};
      return {
        ...item,
        detectedSeverity: thresholdItem.detectedSeverity,
        detectedSeverityScore: thresholdItem.detectedSeverityScore,
        isAnomaly: thresholdItem.isAnomaly,
        zScore: zScoreItem.zScore,
        zScoreAnomaly: zScoreItem.zScoreAnomaly,
        zScoreSeverity: zScoreItem.zScoreSeverity,
        isolationForestAnomaly: isolationForestItem.isolationForestAnomaly,
        isolationForestScore: isolationForestItem.isolationForestScore,
        isolationForestSeverity: isolationForestItem.isolationForestSeverity,
        isolationForestWarning: isolationForestItem.isolationForestWarning,
        detector: selectedDetector,
        selectedDetector,
        incidentId: runIncident.id
      };
    })
  ];

  const storedRun = {
    run: runSummary,
    result: JSON.parse(JSON.stringify(responseData)),
    telemetry: JSON.parse(JSON.stringify(persistedTelemetry)),
    incident: JSON.parse(JSON.stringify(runIncident)),
    alerts: JSON.parse(JSON.stringify(runAlerts))
  };
  await persistence.saveScenarioRun({
    run: {
      ...runSummary,
      scenarioName: scenario.name,
      groundTruthRootCause: scenario.rootCause
    },
    result: storedRun.result,
    telemetry: storedRun.telemetry,
    incident: storedRun.incident,
    alerts: storedRun.alerts
  });
  await recordAuditLog({
    actionType: 'incident_created',
    entityType: 'incident',
    entityId: runIncident.id,
    incidentId: runIncident.id,
    runId,
    afterState: {
      status: runIncident.status,
      title: runIncident.title,
      rootCause: runIncident.rootCause
    },
    reason: 'Incident created from scenario-run telemetry',
    metadata: { scenarioId: scenario.id, affectedServices: runIncident.affectedServices }
  });
  await recordAuditLog({
    actionType: 'rca_ranking_generated',
    entityType: 'incident',
    entityId: runIncident.id,
    incidentId: runIncident.id,
    runId,
    afterState: runIncident.rca?.dependencyAware?.ranking || [],
    reason: 'Dependency-aware RCA ranking generated from scenario telemetry',
    metadata: {
      predictedRootCause: runIncident.rca?.dependencyAware?.predictedRootCause || null,
      candidateCount: runIncident.rca?.dependencyAware?.ranking?.length || 0
    }
  });
  await recordAuditLog({
    actionType: 'scenario_run_completed',
    entityType: 'scenario_run',
    entityId: runId,
    incidentId: runIncident.id,
    runId,
    beforeState: { status: 'running' },
    afterState: { status: runSummary.status, completedAt: runSummary.completedAt },
    reason: `Scenario run ${scenario.id} completed successfully`,
    metadata: { scenarioId: scenario.id, detector: selectedDetector }
  });
  scenarioRuns.push(storedRun);
  scenarioRunTelemetry.push(...storedRun.telemetry);

  res.status(201).json(responseData);
}

app.post('/api/scenarios/:scenarioId/run', async (req, res) => {
  if (activeEvaluationId || scenarioPipelineActive) {
    return res.status(409).json({
      error: 'A scenario run or evaluation batch is already active'
    });
  }
  if (persistence.isConfigured() &&
      !rateLimit(`scenario:${req.ip}`, SCENARIO_RATE_LIMIT)) {
    return res.status(429).json({
      error: 'Scenario run rate limit exceeded. Retry later.'
    });
  }

  scenarioPipelineActive = true;
  try {
    await handleScenarioRun(req, res);
  } catch (error) {
    if (req.auditRunId) {
      await recordAuditLog({
        actionType: 'scenario_run_failed',
        entityType: 'scenario_run',
        entityId: req.auditRunId,
        runId: req.auditRunId,
        beforeState: { status: 'running' },
        afterState: { status: 'failed' },
        reason: error.message || 'Scenario run failed',
        metadata: { scenarioId: req.params.scenarioId }
      });
    }
    throw error;
  } finally {
    scenarioPipelineActive = false;
  }
});

const EVALUATION_DETECTORS = [
  'threshold',
  'z-score',
  'isolation-forest'
];
const EVALUATION_RCA_METHODS = [
  'severity-only',
  'severity-plus-timing',
  'severity-timing-dependency',
  'full-rca'
];
const MAX_EVALUATION_RUNS = 100;

function validateEvaluationBatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createRequestError('Request body must be a JSON object');
  }
  if (!Array.isArray(body.scenarioIds) || body.scenarioIds.length === 0) {
    throw createRequestError('scenarioIds must be a non-empty array');
  }
  if (body.scenarioIds.length > 20 || body.scenarioIds.some((id) => typeof id !== 'string')) {
    throw createRequestError('scenarioIds must contain at most 20 scenario IDs');
  }
  if (new Set(body.scenarioIds).size !== body.scenarioIds.length) {
    throw createRequestError('scenarioIds must not contain duplicates');
  }
  const unknownScenario = body.scenarioIds.find((id) => !getScenario(id));
  if (unknownScenario) {
    throw createRequestError(`Unknown scenarioId: ${unknownScenario}`);
  }
  if (!Array.isArray(body.detectors) || body.detectors.length === 0) {
    throw createRequestError('detectors must be a non-empty array');
  }
  if (body.detectors.some((detector) => !EVALUATION_DETECTORS.includes(detector))) {
    throw createRequestError(
      `detectors must contain only ${EVALUATION_DETECTORS.join(', ')}`
    );
  }
  if (new Set(body.detectors).size !== body.detectors.length) {
    throw createRequestError('detectors must not contain duplicates');
  }
  if (!Number.isSafeInteger(body.repetitions) || body.repetitions < 1 || body.repetitions > 20) {
    throw createRequestError('repetitions must be an integer between 1 and 20');
  }
  if (!Number.isSafeInteger(body.seedStart) || body.seedStart < 0) {
    throw createRequestError('seedStart must be a non-negative safe integer');
  }

  const rcaMethods = (body.variants ?? body.rcaMethods) === undefined
    ? EVALUATION_RCA_METHODS
    : body.variants ?? body.rcaMethods;
  if (!Array.isArray(rcaMethods) || rcaMethods.length === 0 ||
      rcaMethods.some((method) => !EVALUATION_RCA_METHODS.includes(method))) {
    throw createRequestError(
      `rcaMethods must contain only ${EVALUATION_RCA_METHODS.join(', ')}`
    );
  }
  if (new Set(rcaMethods).size !== rcaMethods.length) {
    throw createRequestError('rcaMethods must not contain duplicates');
  }

  const totalRuns = body.scenarioIds.length * body.detectors.length * body.repetitions;
  if (totalRuns > MAX_EVALUATION_RUNS) {
    throw createRequestError(`An evaluation batch may contain at most ${MAX_EVALUATION_RUNS} runs`);
  }
  if (!Number.isSafeInteger(body.seedStart + totalRuns - 1)) {
    throw createRequestError('seedStart plus the batch run count exceeds the safe integer range');
  }

  return {
    config: {
      scenarioIds: [...body.scenarioIds],
      detectors: [...body.detectors],
      repetitions: body.repetitions,
      seedStart: body.seedStart,
      rcaMethods: [...rcaMethods],
      variants: [...rcaMethods],
      seedPolicy: 'seedStart plus zero-based run order (scenario, detector, repetition)'
    },
    totalRuns
  };
}

async function invokeScenarioRun(scenarioId, body) {
  let statusCode = 200;
  let responseBody;
  const response = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(value) {
      responseBody = value;
      return value;
    }
  };

  await handleScenarioRun({ params: { scenarioId }, body }, response);
  if (statusCode !== 201) {
    throw createRequestError(responseBody?.error || 'Scenario evaluation run failed', statusCode);
  }
  return responseBody;
}

function createEvaluationRunRecord({
  scenarioId,
  detector,
  repetition,
  seed,
  startedAt,
  completedAt,
  runResult,
  rcaMethods
}) {
  const rcaResults = runResult.evaluation.filter((item) =>
    rcaMethods.includes(item.method)
  );
  const rcaRankings = Object.fromEntries(rcaResults.map((item) => {
    const rankingKey = {
      'severity-only': 'baseline',
      'severity-plus-timing': 'timingAware',
      'severity-timing-dependency': 'dependencyAware',
      'full-rca': 'fullRca'
    }[item.method];
    return [item.method, runResult.incident.rca[rankingKey]];
  }));
  const rcaMetrics = rcaResults.map((item) => ({
    method: item.method,
    top1Correct: item.top1Correct,
    top3Correct: item.top3Correct,
    reciprocalRank: item.reciprocalRank,
    diagnosisLatencyMs: runResult.diagnosisLatencyMsByMethod?.[item.method] ?? null
  }));
  const detectorResult = runResult.detectorEvaluation;
  const alertMetrics = runResult.alertCorrelationMetrics || {
    rawAlertCount: 0,
    groupedIncidentCount: 0,
    alertReductionRatio: 0
  };

  return {
    scenarioId,
    detector,
    repetition,
    seed,
    runId: runResult.runId,
    startedAt,
    completedAt,
    groundTruth: runResult.scenario.groundTruthRootCause,
    detectorResult,
    rcaRankings,
    metrics: {
      detector: {
        precision: detectorResult.precision,
        recall: detectorResult.recall,
        f1Score: detectorResult.f1Score,
        falsePositiveRate: detectorResult.falsePositiveRate,
        detectionDelaySeconds: detectorResult.detectionDelaySeconds
      },
      rca: rcaMetrics
    },
    alertMetrics,
    runResult: {
      selectedDetector: runResult.selectedDetector,
      incidentId: runResult.incident.id,
      predictedRootCause: runResult.incident.rootCause
    }
  };
}

async function runEvaluationBatch(batch) {
  scenarioPipelineActive = true;
  batch.status = 'running';
  batch.startedAt = new Date().toISOString();
  await persistence.updateEvaluationBatch(batch);

  const results = [];
  let runIndex = 0;
  try {
    for (const scenarioId of batch.config.scenarioIds) {
      for (const detector of batch.config.detectors) {
        for (let repetition = 1; repetition <= batch.config.repetitions; repetition += 1) {
          const seed = batch.config.seedStart + runIndex;
          const startedAt = new Date().toISOString();
          const runResult = await invokeScenarioRun(scenarioId, {
            detector,
            seed,
            startedAt
          });
          const completedAt = new Date().toISOString();
          const evaluationResult = createEvaluationRunRecord({
            scenarioId,
            detector,
            repetition,
            seed,
            startedAt,
            completedAt,
            runResult,
            rcaMethods: batch.config.rcaMethods
          });

          await persistence.appendEvaluationRun(batch.evaluationId, evaluationResult);
          results.push(evaluationResult);
          runIndex += 1;
          batch.completedRuns = results.length;
          batch.progressPercent = Math.round((batch.completedRuns / batch.totalRuns) * 100);
          batch.aggregateMetrics = aggregateEvaluationResults(results);
          await persistence.updateEvaluationBatch(batch);
        }
      }
    }

    batch.status = 'completed';
    batch.completedAt = new Date().toISOString();
    batch.progressPercent = 100;
    batch.aggregateMetrics = aggregateEvaluationResults(results);
    await persistence.updateEvaluationBatch(batch);
  } catch (error) {
    batch.status = 'failed';
    batch.completedAt = new Date().toISOString();
    batch.error = error.message || 'Evaluation batch failed';
    batch.aggregateMetrics = aggregateEvaluationResults(results);
    try {
      await persistence.updateEvaluationBatch(batch);
    } catch (persistError) {
      console.error('Could not persist failed evaluation batch status', persistError);
    }
  } finally {
    scenarioPipelineActive = false;
    activeEvaluationId = null;
  }
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function evaluationBatchCsv(batch) {
  const columns = [
    'evaluationId', 'scenarioId', 'detector', 'repetition', 'seed', 'runId',
    'startedAt', 'completedAt', 'groundTruth', 'rcaMethod',
    'predictedRootCause', 'rcaRanking', 'precision',
    'recall', 'f1Score', 'falsePositiveRate', 'detectionDelaySeconds',
    'top1Correct', 'top3Correct', 'reciprocalRank', 'diagnosisLatencyMs',
    'rawAlertCount', 'groupedIncidentCount', 'alertReductionRatio'
  ];
  const rows = batch.results.flatMap((result) => result.metrics.rca.map((rca) => {
    const rcaRanking = result.rcaRankings[rca.method];
    return {
      evaluationId: batch.evaluationId,
      scenarioId: result.scenarioId,
      detector: result.detector,
      repetition: result.repetition,
      seed: result.seed,
      runId: result.runId,
      startedAt: result.startedAt,
      completedAt: result.completedAt,
      groundTruth: result.groundTruth,
      rcaMethod: rca.method,
      predictedRootCause: rcaRanking?.predictedRootCause,
      rcaRanking: JSON.stringify(rcaRanking?.ranking || []),
      ...result.metrics.detector,
      top1Correct: rca.top1Correct,
      top3Correct: rca.top3Correct,
      reciprocalRank: rca.reciprocalRank,
      diagnosisLatencyMs: rca.diagnosisLatencyMs,
      ...result.alertMetrics
    };
  }));

  return [
    columns.join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))
  ].join('\r\n');
}

async function submitEvaluationBatch(req, res) {
  if (persistence.isConfigured() &&
      !rateLimit(`evaluation:${req.ip}`, EVALUATION_RATE_LIMIT)) {
    return res.status(429).json({
      error: 'Evaluation batch rate limit exceeded. Retry later.'
    });
  }
  const { config, totalRuns } = validateEvaluationBatch(req.body);
  if (activeEvaluationId || scenarioPipelineActive) {
    return res.status(409).json({
      error: 'An evaluation batch or scenario run is already active',
      activeEvaluationId
    });
  }

  const batch = {
    evaluationId: crypto.randomUUID(),
    config,
    status: 'queued',
    totalRuns,
    completedRuns: 0,
    progressPercent: 0,
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    error: null,
    aggregateMetrics: aggregateEvaluationResults([])
  };
  activeEvaluationId = batch.evaluationId;

  try {
    await persistence.createEvaluationBatch(batch);
  } catch (error) {
    activeEvaluationId = null;
    throw error;
  }

  setImmediate(() => {
    runEvaluationBatch(batch).catch((error) => {
      console.error('Evaluation batch worker failed', error);
    });
  });
  res.status(202).json(batch);
}

app.post('/api/evaluation/runs', submitEvaluationBatch);
app.post('/api/evaluation/ablation', submitEvaluationBatch);

app.get('/api/evaluation/runs', async (req, res) => {
  const limit = parseLimit(req.query.limit, 50, 200);
  res.json(await persistence.listEvaluationBatches(limit));
});

async function exportEvaluationBatch(req, res) {
  const { evaluationId } = req.params;
  if (!UUID_PATTERN.test(evaluationId)) {
    return res.status(400).json({ error: 'evaluationId must be a UUID' });
  }
  const format = req.query.format || 'json';
  if (!['csv', 'json'].includes(format)) {
    return res.status(400).json({ error: 'format must be csv or json' });
  }
  const batch = await persistence.getEvaluationBatch(evaluationId);
  if (!batch) {
    return res.status(404).json({ error: 'Evaluation batch not found' });
  }
  if (format === 'csv') {
    res.type('text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="evaluation-${evaluationId}.csv"`);
    return res.send(evaluationBatchCsv(batch));
  }
  res.setHeader('Content-Disposition', `attachment; filename="evaluation-${evaluationId}.json"`);
  res.json(batch);
}

app.get('/api/evaluation/runs/:evaluationId/export', exportEvaluationBatch);
app.get('/api/evaluation/ablation/:evaluationId/export', exportEvaluationBatch);

async function getEvaluationBatch(req, res) {
  const { evaluationId } = req.params;
  if (!UUID_PATTERN.test(evaluationId)) {
    return res.status(400).json({ error: 'evaluationId must be a UUID' });
  }
  const batch = await persistence.getEvaluationBatch(evaluationId);
  if (!batch) {
    return res.status(404).json({ error: 'Evaluation batch not found' });
  }
  res.json(batch);
}

app.get('/api/evaluation/runs/:evaluationId', getEvaluationBatch);
app.get('/api/evaluation/ablation/:evaluationId', getEvaluationBatch);

/* Scenario-specific simulated remediation routes */

app.post('/api/incidents/:incidentId/remediation/recommend', async (req, res) => {
  const context = await getScenarioIncidentContext(req.params.incidentId);
  if (!context) {
    return res.status(404).json({ error: 'Scenario incident not found' });
  }

  const existing = await getRemediationForIncident(req.params.incidentId);
  if (existing) {
    return res.json({ remediation: existing, auditEntries: existing.auditEntries || [] });
  }

  const priorPlan = context.incident.remediation;
  const scenario = getScenario(context.incident.scenarioId);
  const remedy = scenario
    ? getRemedyForScenario(scenario)
    : {
        action: priorPlan?.recommendedAction,
        targetMetric: priorPlan?.targetMetric,
        recoveryValue: priorPlan?.recoveryValue,
        recoveryLimit: priorPlan?.recoveryLimit,
        recoveryService: priorPlan?.targetService
      };
  if (!remedy.action || !remedy.targetMetric ||
      !Number.isFinite(Number(remedy.recoveryValue)) ||
      !Number.isFinite(Number(remedy.recoveryLimit))) {
    return res.status(422).json({
      error: 'No supported simulated recovery profile is available for this incident'
    });
  }

  const ranking = context.incident.rca?.dependencyAware?.ranking || [];
  const matchingCandidate = ranking.find(
    (candidate) => candidate.service === (remedy.recoveryService || context.incident.rootCause)
  );
  const candidateScore = Number(matchingCandidate?.score);
  const auditEntry = createRemediationAuditEntry('recommendation_created', {
    recommendedAction: remedy.action,
    targetService: remedy.recoveryService || context.incident.rootCause
  });
  const remediation = {
    remediationId: crypto.randomUUID(),
    incidentId: String(context.incident.id),
    runId: context.runId,
    recommendedAction: remedy.action,
    targetService: remedy.recoveryService || context.incident.rootCause,
    reason: `Scenario ${context.incident.scenarioId} (${context.incident.faultType}) has a simulated recovery profile for ${remedy.targetMetric}.`,
    confidence: Number.isFinite(candidateScore)
      ? Math.max(0, Math.min(1, candidateScore))
      : 0.5,
    status: 'pending_approval',
    requestedAt: new Date().toISOString(),
    approvedAt: null,
    executedAt: null,
    recoveryVerifiedAt: null,
    executionResult: null,
    recoveryResult: null,
    auditEntries: [auditEntry],
    targetMetric: remedy.targetMetric,
    recoveryValue: Number(remedy.recoveryValue),
    recoveryLimit: Number(remedy.recoveryLimit)
  };

  await persistRemediationChange({
    remediation,
    context,
    auditEntries: [auditEntry]
  });
  await recordAuditLog({
    actionType: 'remediation_recommended',
    entityType: 'remediation',
    entityId: remediation.remediationId,
    incidentId: remediation.incidentId,
    runId: remediation.runId,
    remediationId: remediation.remediationId,
    beforeState: { status: 'recommended' },
    afterState: {
      status: remediation.status,
      recommendedAction: remediation.recommendedAction,
      targetService: remediation.targetService
    },
    reason: remediation.reason,
    metadata: { confidence: remediation.confidence }
  });
  res.status(201).json({ remediation, auditEntries: remediation.auditEntries });
});

app.get('/api/incidents/:incidentId/remediation', async (req, res) => {
  const remediation = await getRemediationForIncident(req.params.incidentId);
  if (!remediation) {
    return res.status(404).json({ error: 'Remediation has not been recommended for this incident' });
  }

  const context = await getScenarioIncidentContext(req.params.incidentId);
  res.json({
    remediation,
    auditEntries: persistence.isEnabled()
      ? await persistence.listRemediationAuditEntries(remediation.remediationId)
      : remediation.auditEntries || [],
    incident: context?.incident || null
  });
});

app.get('/api/remediations', async (req, res) => {
  const filters = { limit: parseLimit(req.query.limit, 100, 1000) };
  for (const key of ['incidentId', 'status', 'from', 'to']) {
    if (req.query[key] === undefined) {
      continue;
    }
    if (typeof req.query[key] !== 'string' || req.query[key].length === 0) {
      throw createRequestError(`${key} must be a non-empty string`);
    }
    filters[key] = req.query[key];
  }

  const allowedStatuses = [
    'recommended',
    'pending_approval',
    'approved',
    'rejected',
    'executing',
    'completed',
    'failed'
  ];
  if (filters.status && !allowedStatuses.includes(filters.status)) {
    throw createRequestError(`status must be one of ${allowedStatuses.join(', ')}`);
  }
  for (const key of ['from', 'to']) {
    if (filters[key] && !Number.isFinite(new Date(filters[key]).getTime())) {
      throw createRequestError(`${key} must be a valid date`);
    }
  }
  if (filters.from && filters.to && new Date(filters.from) > new Date(filters.to)) {
    throw createRequestError('from must be earlier than or equal to to');
  }

  if (persistence.isEnabled()) {
    return res.json(await persistence.listRemediations(filters));
  }
  const from = filters.from ? new Date(filters.from).getTime() : null;
  const to = filters.to ? new Date(filters.to).getTime() : null;
  res.json(remediationRecords
    .filter((item) =>
      (!filters.incidentId || String(item.incidentId) === filters.incidentId) &&
      (!filters.status || item.status === filters.status) &&
      (from === null || new Date(item.requestedAt).getTime() >= from) &&
      (to === null || new Date(item.requestedAt).getTime() <= to)
    )
    .slice(0, filters.limit));
});

async function updateRemediationDecision(req, res, decision) {
  if (!UUID_PATTERN.test(req.params.remediationId)) {
    return res.status(400).json({ error: 'remediationId must be a UUID' });
  }
  const remediation = await getRemediationById(req.params.remediationId);
  if (!remediation) {
    return res.status(404).json({ error: 'Remediation not found' });
  }
  if (remediation.status !== 'pending_approval') {
    return res.status(409).json({
      error: 'Remediation must be pending approval for an operator decision',
      currentStatus: remediation.status
    });
  }

  const context = await getScenarioIncidentContext(remediation.incidentId);
  if (!context) {
    return res.status(404).json({ error: 'Scenario incident not found' });
  }
  const auditEntry = createRemediationAuditEntry(decision, {
    operator: typeof req.body?.operator === 'string' && req.body.operator.length > 0
      ? req.body.operator
      : 'operator'
  });
  const previousStatus = remediation.status;
  remediation.status = decision === 'approved' ? 'approved' : 'rejected';
  if (decision === 'approved') {
    remediation.approvedAt = auditEntry.occurredAt;
  }
  remediation.auditEntries = [...(remediation.auditEntries || []), auditEntry];
  await persistRemediationChange({
    remediation,
    context,
    auditEntries: [auditEntry]
  });
  await recordAuditLog({
    actor: auditEntry.details.operator,
    actionType: decision === 'approved'
      ? 'remediation_approved'
      : 'remediation_rejected',
    entityType: 'remediation',
    entityId: remediation.remediationId,
    incidentId: remediation.incidentId,
    runId: remediation.runId,
    remediationId: remediation.remediationId,
    beforeState: { status: previousStatus },
    afterState: { status: remediation.status },
    reason: decision === 'approved'
      ? 'Operator approved the simulated remediation'
      : 'Operator rejected the simulated remediation',
    metadata: auditEntry.details
  });
  res.json({ remediation, auditEntries: remediation.auditEntries });
}

app.post('/api/remediations/:remediationId/approve', async (req, res) =>
  updateRemediationDecision(req, res, 'approved'));

app.post('/api/remediations/:remediationId/reject', async (req, res) =>
  updateRemediationDecision(req, res, 'rejected'));

app.post('/api/remediations/:remediationId/execute', async (req, res) => {
  if (!UUID_PATTERN.test(req.params.remediationId)) {
    return res.status(400).json({ error: 'remediationId must be a UUID' });
  }
  const remediation = await getRemediationById(req.params.remediationId);
  if (!remediation) {
    return res.status(404).json({ error: 'Remediation not found' });
  }
  if (remediation.status !== 'approved') {
    return res.status(409).json({
      error: 'Remediation must be approved before simulated execution',
      currentStatus: remediation.status
    });
  }

  const context = await getScenarioIncidentContext(remediation.incidentId);
  if (!context) {
    return res.status(404).json({ error: 'Scenario incident not found' });
  }
  const preActionSample = context.telemetry
    .filter((item) =>
      item.service === remediation.targetService &&
      (item.metric_name ?? item.metricName) === remediation.targetMetric &&
      !item.isRecoveryTelemetry &&
      Number.isFinite(Number(item.metric_value ?? item.metricValue))
    )
    .sort((first, second) =>
      new Date(second.timestamp).getTime() - new Date(first.timestamp).getTime()
    )[0];
  const preActionValue = preActionSample
    ? Number(preActionSample.metric_value ?? preActionSample.metricValue)
    : null;

  const approvedStatus = remediation.status;
  remediation.status = 'executing';
  const executionStarted = createRemediationAuditEntry('execution_started', {
    mode: 'simulated',
    preActionValue
  });
  remediation.auditEntries = [...(remediation.auditEntries || []), executionStarted];
  await persistRemediationChange({
    remediation,
    context,
    auditEntries: [executionStarted]
  });
  await recordAuditLog({
    actionType: 'remediation_executed',
    entityType: 'remediation',
    entityId: remediation.remediationId,
    incidentId: remediation.incidentId,
    runId: remediation.runId,
    remediationId: remediation.remediationId,
    beforeState: { status: approvedStatus },
    afterState: { status: 'executing' },
    reason: 'Approved simulated remediation execution started',
    metadata: executionStarted.details
  });

  const recoveryTelemetry = createRecoveryTelemetry({
    ...context.incident,
    remediation
  });
  recoveryTelemetry.runId = remediation.runId;
  const recoveryResult = verifyRecovery(remediation, recoveryTelemetry, preActionValue);
  const executedAt = new Date().toISOString();
  remediation.executedAt = executedAt;
  remediation.recoveryVerifiedAt = executedAt;
  remediation.executionResult = {
    simulated: true,
    status: 'completed',
    message: `Generated post-action ${remediation.targetMetric} telemetry for ${remediation.targetService}`,
    telemetryId: recoveryTelemetry.id
  };
  remediation.recoveryResult = {
    ...recoveryResult,
    preActionTimestamp: preActionSample?.timestamp || null,
    postActionTimestamp: recoveryTelemetry.timestamp
  };
  remediation.status = recoveryResult.recovered ? 'completed' : 'failed';
  remediation.auditEntries = [...remediation.auditEntries,
    createRemediationAuditEntry('execution_completed', remediation.executionResult),
    createRemediationAuditEntry('recovery_verified', remediation.recoveryResult)
  ];
  context.incident.recoveryVerification = remediation.recoveryResult;
  if (recoveryResult.recovered) {
    context.incident.status = 'resolved';
    context.incident.resolvedAt = executedAt;
    const linkedAlertIds = new Set((context.incident.alertIds || []).map(String));
    [...context.alerts, ...alerts].forEach((alert) => {
      if (alert.status === 'open' &&
          (linkedAlertIds.has(String(alert.id)) ||
            (linkedAlertIds.size === 0 && context.incident.affectedServices?.includes(alert.service)))) {
        alert.status = 'resolved';
      }
    });
  } else {
    context.incident.status = 'open';
  }

  const finalAuditEntries = remediation.auditEntries.slice(-2);
  await persistRemediationChange({
    remediation,
    context,
    auditEntries: finalAuditEntries,
    recoveryTelemetry
  });
  await recordAuditLog({
    actionType: recoveryResult.recovered
      ? 'remediation_completed'
      : 'remediation_failed',
    entityType: 'remediation',
    entityId: remediation.remediationId,
    incidentId: remediation.incidentId,
    runId: remediation.runId,
    remediationId: remediation.remediationId,
    beforeState: { status: 'executing' },
    afterState: {
      status: remediation.status,
      executionResult: remediation.executionResult
    },
    reason: recoveryResult.reason,
    metadata: { simulated: true, telemetryId: recoveryTelemetry.id }
  });
  await recordAuditLog({
    actionType: 'recovery_verified',
    entityType: 'incident',
    entityId: remediation.incidentId,
    incidentId: remediation.incidentId,
    runId: remediation.runId,
    remediationId: remediation.remediationId,
    beforeState: {
      metric: remediation.targetMetric,
      value: preActionValue
    },
    afterState: {
      metric: remediation.targetMetric,
      value: recoveryResult.observedValue,
      recovered: recoveryResult.recovered,
      incidentStatus: context.incident.status
    },
    reason: recoveryResult.reason,
    metadata: {
      threshold: recoveryResult.allowedLimit,
      preActionTimestamp: preActionSample?.timestamp || null,
      postActionTimestamp: recoveryTelemetry.timestamp
    }
  });

  res.json({
    remediation,
    recoveryTelemetry,
    recoveryResult: remediation.recoveryResult,
    incident: context.incident
  });
});

/* Existing cost and reset endpoints are kept for your current server client. */

app.get('/api/costs/summary', (req, res) => {
  const logs = telemetry.filter(
    (item) => item.type === 'log'
  ).length;

  const metrics = telemetry.filter(
    (item) => item.type === 'metric'
  ).length;

  const traces = telemetry.filter(
    (item) => item.type === 'trace'
  ).length;

  const events = telemetry.filter(
    (item) => item.type === 'event'
  ).length;

  const logCost = logs * 0.01;
  const metricCost = metrics * 0.001;
  const traceCost = traces * 0.005;
  const eventCost = events * 0.002;

  const estimatedCost =
    logCost + metricCost + traceCost + eventCost;

  res.json({
    logs,
    metrics,
    traces,
    events,
    logCost: Number(logCost.toFixed(4)),
    metricCost: Number(metricCost.toFixed(4)),
    traceCost: Number(traceCost.toFixed(4)),
    eventCost: Number(eventCost.toFixed(4)),
    estimatedCost: Number(estimatedCost.toFixed(4))
  });
});

app.delete('/api/reset', async (req, res) => {
  await persistence.clearScenarioRuns();
  await persistence.clearEvaluationBatches();
  telemetry.length = 0;
  alerts.length = 0;
  incidents.length = 0;
  scenarioRuns.length = 0;
  scenarioRunTelemetry.length = 0;
  predictions.length = 0;
  remediationRecords.length = 0;
  auditLogs.length = 0;

  res.json({
    message: 'All in-memory test data cleared successfully'
  });
});

/* Unknown route and error handling */

app.use((req, res) => {
  res.status(404).json({
    error: 'Route not found',
    path: req.originalUrl
  });
});

app.use((err, req, res, next) => {
  console.error(err);

  const databaseError = persistence.isConfigured() && (
    ['ECONNREFUSED', 'ECONNRESET', '57P01', '57P02', '57P03', '08000', '08003', '08006']
      .includes(err.code) ||
    /connection|database|postgres/i.test(err.message || '')
  );
  if (databaseError) {
    persistence.markUnavailable();
  }

  res.status(databaseError ? 503 : (err.status || 500)).json({
    error: databaseError
      ? 'Database is unavailable. Retry after PostgreSQL is healthy.'
      : (err.message || 'Internal server error')
  });
});

if (require.main === module) {
  (async () => {
    try {
      persistence.configure(process.env.DATABASE_URL);
      const databaseEnabled = await persistence.initialize();
      if (databaseEnabled) {
        await persistence.saveReferenceData({
          scenarios,
          components,
          dependencies
        });
        const restored = await persistence.loadSnapshots();
        alerts.push(...restored.alerts);
        incidents.push(...restored.incidents);
      }
    } catch (error) {
      console.error(`PostgreSQL persistence unavailable: ${error.message}`);
      await persistence.close();
    }

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Backend running on http://localhost:${PORT}`);
    });
  })();
}

module.exports = app;