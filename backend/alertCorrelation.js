const { getAllDependents } = require('./topology');

const DEFAULT_DEDUPLICATION_WINDOW_MS = 60 * 1000;
const DEFAULT_CORRELATION_WINDOW_MS = 60 * 1000;
const DEFAULT_MAX_ALERTS_PER_INCIDENT = 100;

function getConfiguredWindow(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : fallback;
}

function getConfiguredMaximum(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_ALERTS_PER_INCIDENT;
}

let correlationSettings = {
  incidentWindowSeconds: getConfiguredWindow(
    process.env.ALERT_CORRELATION_WINDOW_MS,
    DEFAULT_CORRELATION_WINDOW_MS
  ) / 1000,
  maxAlertsPerIncident: getConfiguredMaximum(
    process.env.ALERT_MAX_ALERTS_PER_INCIDENT
  ),
  deduplicationWindowSeconds: getConfiguredWindow(
    process.env.ALERT_DEDUPLICATION_WINDOW_MS,
    DEFAULT_DEDUPLICATION_WINDOW_MS
  ) / 1000,
  dependencyPathsInfluenceGrouping:
    String(process.env.ALERT_DEPENDENCY_PATH_GROUPING || 'true').toLowerCase() !== 'false'
};

function getCorrelationSettings() {
  return { ...correlationSettings };
}

function setCorrelationSettings(settings) {
  correlationSettings = { ...settings };
  return getCorrelationSettings();
}

function normalizeAlert(rawAlert) {
  const timestampValue = rawAlert.timestamp || rawAlert.firstSeen;
  const parsedTimestamp = new Date(timestampValue || Date.now());
  const timestamp = Number.isFinite(parsedTimestamp.getTime())
    ? parsedTimestamp.toISOString()
    : new Date().toISOString();
  const service = String(
    rawAlert.service ?? rawAlert.serviceName ?? 'unknown'
  );
  const metricName = String(
    rawAlert.metricName ?? rawAlert.metric_name ?? 'unknown'
  );

  return {
    ...rawAlert,
    service,
    alertType: String(
      rawAlert.alertType ?? rawAlert.alert_type ?? metricName
    ),
    metricName,
    metricValue: rawAlert.metricValue ?? rawAlert.metric_value ?? null,
    severity: rawAlert.severity || 'info',
    timestamp,
    firstSeen: timestamp,
    lastSeen: timestamp,
    occurrenceCount: 1,
    evidence: [{ ...rawAlert }]
  };
}

function servicesAreRelated(firstService, secondService) {
  if (firstService === secondService) {
    return true;
  }

  return getAllDependents(firstService).includes(secondService) ||
    getAllDependents(secondService).includes(firstService);
}

function servicesCanCorrelate(firstService, secondService, dependencyPathsInfluenceGrouping) {
  if (firstService === secondService) {
    return true;
  }

  return dependencyPathsInfluenceGrouping &&
    servicesAreRelated(firstService, secondService);
}

function timestampsAreRelated(firstTimestamp, secondTimestamp, windowMs) {
  const firstTime = new Date(firstTimestamp).getTime();
  const secondTime = new Date(secondTimestamp).getTime();

  return Number.isFinite(firstTime) &&
    Number.isFinite(secondTime) &&
    Math.abs(firstTime - secondTime) <= windowMs;
}

function getLinkedAlerts(incident, alerts) {
  const linkedIds = new Set(
    (incident.alertIds || incident.linkedAlertIds || []).map(String)
  );

  return alerts.filter((alert) =>
    linkedIds.has(String(alert.id)) ||
    String(alert.incidentId) === String(incident.id)
  );
}

function findCorrelatedIncident({
  alert,
  alerts,
  incidents,
  correlationWindowMs,
  preferredIncident,
  maxAlertsPerIncident,
  dependencyPathsInfluenceGrouping
}) {
  const hasCapacity = (incident) => {
    const groupedAlertCount = Number.isFinite(Number(incident.groupedAlertCount))
      ? Number(incident.groupedAlertCount)
      : new Set((incident.alertIds || []).map(String)).size;
    return groupedAlertCount < maxAlertsPerIncident;
  };

  const existingIncident = incidents.find(
    (incident) =>
      incident.status === 'open' &&
      String(incident.id) === String(alert.incidentId) &&
      hasCapacity(incident)
  );

  if (existingIncident) {
    return existingIncident;
  }

  const matchingIncident = incidents.find((incident) => {
    if (incident.status !== 'open' || !hasCapacity(incident)) {
      return false;
    }

    return getLinkedAlerts(incident, alerts).some((linkedAlert) =>
      servicesCanCorrelate(
        alert.service,
        linkedAlert.service,
        dependencyPathsInfluenceGrouping
      ) &&
      timestampsAreRelated(
        alert.timestamp,
        linkedAlert.lastSeen || linkedAlert.timestamp,
        correlationWindowMs
      )
    );
  });

  if (matchingIncident) {
    return matchingIncident;
  }

  if (
    preferredIncident &&
    preferredIncident.status === 'open' &&
    !incidents.includes(preferredIncident) &&
    hasCapacity(preferredIncident)
  ) {
    return preferredIncident;
  }

  return null;
}

function createIncident(alert, incidents, settings) {
  const nextId = incidents.reduce(
    (maximum, incident) =>
      Number.isFinite(Number(incident.id))
        ? Math.max(maximum, Number(incident.id))
        : maximum,
    0
  ) + 1;

  return {
    id: nextId,
    title: `${alert.alertType} on ${alert.service}`,
    rootCauseService: alert.service,
    rootCauseReason: `${alert.metricName} reached ${alert.metricValue}`,
    confidence: 0.85,
    severity: alert.severity,
    recommendedAction: alert.recommendedAction || '',
    status: 'open',
    remediationStatus: 'not_requested',
    startedAt: alert.timestamp,
    createdAt: alert.timestamp,
    latestAlertAt: alert.timestamp,
    lastSeenAt: alert.timestamp,
    resolvedAt: null,
    alertIds: [],
    alertEvidence: [],
    affectedServices: [],
    rawAlertCount: 0,
    groupedAlertCount: 0,
    duplicateSuppressedCount: 0,
    correlationWindowSeconds: settings.incidentWindowSeconds,
    correlatedServices: []
  };
}

function attachAlertEvidence(incident, alert, rawAlert, { isDuplicate, settings }) {
  incident.alertIds ||= [];
  incident.alertEvidence ||= [];
  incident.affectedServices ||= [];
  incident.correlatedServices ||= [];

  const timestamp = rawAlert.timestamp || alert.lastSeen || alert.timestamp;
  const earliest = incident.startedAt || incident.createdAt;
  if (!earliest || new Date(timestamp).getTime() < new Date(earliest).getTime()) {
    incident.startedAt = timestamp;
    incident.createdAt = timestamp;
  }
  const latest = incident.latestAlertAt || incident.lastSeenAt || incident.startedAt;
  if (!latest || new Date(timestamp).getTime() > new Date(latest).getTime()) {
    incident.latestAlertAt = timestamp;
    incident.lastSeenAt = timestamp;
  }

  const existingGroupedCount = new Set(incident.alertIds.map(String)).size;
  if (!Number.isFinite(incident.rawAlertCount)) {
    incident.rawAlertCount = Math.max(
      existingGroupedCount,
      Array.isArray(incident.alertEvidence) ? incident.alertEvidence.length : 0
    );
  }
  if (!Number.isFinite(incident.duplicateSuppressedCount)) {
    incident.duplicateSuppressedCount = Math.max(
      0,
      incident.rawAlertCount - existingGroupedCount
    );
  }
  incident.rawAlertCount += 1;
  incident.duplicateSuppressedCount +=
    (isDuplicate ? 1 : 0);
  incident.correlationWindowSeconds = settings.incidentWindowSeconds;

  if (!incident.alertIds.some((id) => String(id) === String(alert.id))) {
    incident.alertIds.push(alert.id);
  }
  incident.groupedAlertCount = new Set(incident.alertIds.map(String)).size;

  incident.alertEvidence.push({
    alertId: alert.id,
    evidence: { ...rawAlert }
  });

  if (!incident.affectedServices.includes(alert.service)) {
    incident.affectedServices.push(alert.service);
  }
  if (!incident.correlatedServices.includes(alert.service)) {
    incident.correlatedServices.push(alert.service);
  }
}

function recordAlert({
  rawAlert,
  alerts,
  incidents,
  deduplicationWindowMs,
  correlationWindowMs,
  maxAlertsPerIncident,
  dependencyPathsInfluenceGrouping,
  settings = correlationSettings,
  preferredIncident
}) {
  const normalized = normalizeAlert(rawAlert);
  const dedupeWindow = deduplicationWindowMs ??
    settings.deduplicationWindowSeconds * 1000;
  const incidentWindow = correlationWindowMs ??
    settings.incidentWindowSeconds * 1000;
  const maximumAlerts = maxAlertsPerIncident ?? settings.maxAlertsPerIncident;
  const useDependencyPaths = dependencyPathsInfluenceGrouping ??
    settings.dependencyPathsInfluenceGrouping;

  const duplicate = alerts
    .filter((alert) =>
      alert.status === 'open' &&
      alert.incidentId != null &&
      incidents.some((incident) =>
        incident.status === 'open' &&
        String(incident.id) === String(alert.incidentId)
      ) &&
      alert.service === normalized.service &&
      alert.alertType === normalized.alertType &&
      alert.metricName === normalized.metricName &&
      timestampsAreRelated(
        normalized.timestamp,
        alert.lastSeen || alert.timestamp,
        dedupeWindow
      )
    )
    .sort((first, second) =>
      new Date(second.lastSeen || second.timestamp).getTime() -
      new Date(first.lastSeen || first.timestamp).getTime()
    )[0];

  let alert = duplicate;
  let incident = duplicate
    ? incidents.find((item) =>
        item.status === 'open' && String(item.id) === String(duplicate.incidentId)
      )
    : findCorrelatedIncident({
        alert: normalized,
        alerts,
        incidents,
        correlationWindowMs: incidentWindow,
        preferredIncident,
        maxAlertsPerIncident: maximumAlerts,
        dependencyPathsInfluenceGrouping: useDependencyPaths
      });

  if (alert) {
    alert.occurrenceCount = (alert.occurrenceCount || 1) + 1;
    const firstSeen = alert.firstSeen || alert.timestamp;
    alert.firstSeen = new Date(normalized.timestamp) < new Date(firstSeen)
      ? normalized.timestamp
      : firstSeen;
    alert.lastSeen = new Date(normalized.timestamp) >
      new Date(alert.lastSeen || alert.timestamp)
      ? normalized.timestamp
      : alert.lastSeen || alert.timestamp;
    alert.latestMetricValue = normalized.metricValue;
    alert.latestSeverity = normalized.severity;
    alert.evidence.push({ ...rawAlert });
  } else {
    const nextId = alerts.reduce(
      (maximum, existingAlert) =>
        Number.isFinite(Number(existingAlert.id))
          ? Math.max(maximum, Number(existingAlert.id))
          : maximum,
      0
    ) + 1;

    alert = {
      ...normalized,
      id: nextId,
      status: normalized.status || 'open'
    };
    alerts.push(alert);
  }

  if (!incident) {
    incident = createIncident(alert, incidents, settings);
    incidents.push(incident);
  } else if (!incidents.includes(incident)) {
    incidents.push(incident);
  }

  alert.incidentId = incident.id;

  attachAlertEvidence(incident, alert, rawAlert, {
    isDuplicate: Boolean(duplicate),
    settings: {
      ...settings,
      incidentWindowSeconds: incidentWindow / 1000
    }
  });

  return { alert, incident, isDuplicate: Boolean(duplicate) };
}

module.exports = {
  DEFAULT_CORRELATION_WINDOW_MS,
  DEFAULT_DEDUPLICATION_WINDOW_MS,
  DEFAULT_MAX_ALERTS_PER_INCIDENT,
  getConfiguredWindow,
  getCorrelationSettings,
  setCorrelationSettings,
  normalizeAlert,
  recordAlert,
  servicesAreRelated
};