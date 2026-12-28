import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { apiUrl } from './api';
import './App.css';

const lazyChartComponent = (name) =>
  lazy(() => import('./chartComponents.jsx').then((components) => ({
    default: components[name]
  })));
const Bar = lazyChartComponent('Bar');
const BarChart = lazyChartComponent('BarChart');
const CartesianGrid = lazyChartComponent('CartesianGrid');
const ComposedChart = lazyChartComponent('ComposedChart');
const Legend = lazyChartComponent('Legend');
const Line = lazyChartComponent('Line');
const LineChart = lazyChartComponent('LineChart');
const ResponsiveContainer = lazyChartComponent('ResponsiveContainer');
const Scatter = lazyChartComponent('Scatter');
const Tooltip = lazyChartComponent('Tooltip');
const XAxis = lazyChartComponent('XAxis');
const YAxis = lazyChartComponent('YAxis');

const CHART_GRID_COLOR = 'rgba(148, 163, 184, 0.14)';
const CHART_TICK_COLOR = '#CBD5E1';
const CHART_TOOLTIP_STYLE = {
  background: '#0B1A30',
  border: '1px solid rgba(148, 163, 184, 0.3)',
  borderRadius: 8,
  color: '#F8FAFC',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.32)'
};
const PREDICTION_METRICS = [
  'cpu_usage',
  'memory_usage',
  'latency_ms',
  'error_rate',
  'packet_loss'
];

const ACRONYMS = {
  api: 'API',
  ols: 'OLS',
  rca: 'RCA',
  sql: 'SQL'
};

const DASHBOARD_VIEWS = [
  { id: 'overview', label: 'Overview', description: 'A concise view of current incident operations and the latest system activity.' },
  {
    id: 'experiment',
    label: 'Run Experiment',
    heroEyebrow: 'EXPERIMENT WORKSPACE',
    titlePrefix: 'Run ',
    titleHighlight: 'Experiment',
    description: 'Configure and run a single controlled fault scenario with a deterministic seed.'
  },
  {
    id: 'telemetry',
    label: 'Telemetry & Forecast',
    heroEyebrow: 'SIGNAL TELEMETRY',
    titlePrefix: 'Telemetry & ',
    titleHighlight: 'Forecast',
    description: 'Inspect detector-flagged trends and generate labeled 60s OLS estimates.'
  },
  {
    id: 'incidents',
    label: 'Incidents',
    heroEyebrow: 'INCIDENT OPERATIONS',
    titlePrefix: 'Correlated ',
    titleHighlight: 'Incidents',
    description: 'Investigate grouped alerts, cascading timelines, and service dependencies.'
  },
  {
    id: 'rca',
    label: 'RCA & Evaluation',
    heroEyebrow: 'ROOT CAUSE ANALYSIS',
    titlePrefix: 'RCA & ',
    titleHighlight: 'Evaluation',
    description: 'Compare detector performance and 4-variant rankings; rankings are hypotheses.'
  },
  {
    id: 'remediation',
    label: 'Remediation',
    heroEyebrow: 'APPROVAL-GATED RECOVERY',
    titlePrefix: 'Controlled ',
    titleHighlight: 'Remediation',
    description: 'Request, approve, and verify simulated recovery actions safely.'
  },
  {
    id: 'audit',
    label: 'Audit',
    heroEyebrow: 'IMMUTABLE RECORD',
    titlePrefix: 'System ',
    titleHighlight: 'Audit',
    description: 'Review append-only, system-generated records of operational transitions.'
  }
];

function getMetricUnit(metric) {
  if (metric === 'latency_ms') return 'ms';
  if (['cpu_usage', 'memory_usage', 'error_rate', 'packet_loss'].includes(metric)) return '%';
  if (['service_crash', 'database_unavailable'].includes(metric)) return 'state';
  return metric || 'unit unavailable';
}

function formatMetricValue(metric, value) {
  return `${Number(value).toFixed(2)} ${getMetricUnit(metric)}`;
}

function formatMetricDifference(metric, before, after) {
  if (before == null || before === '' || after == null || after === '') {
    return 'Change unavailable';
  }
  const beforeValue = Number(before);
  const afterValue = Number(after);
  if (!Number.isFinite(beforeValue) || !Number.isFinite(afterValue)) {
    return 'Change unavailable';
  }

  const delta = beforeValue - afterValue;
  const direction = delta >= 0 ? 'lower' : 'higher';
  const unit = getMetricUnit(metric);
  const absoluteChange = unit === '%'
    ? `${Math.abs(delta).toFixed(2)} percentage points`
    : `${Math.abs(delta).toFixed(2)} ${unit}`;
  if (beforeValue === 0) {
    return `${absoluteChange} ${direction}`;
  }

  const relativeChange = `${(Math.abs(delta) / Math.abs(beforeValue) * 100).toFixed(1)}%`;
  return `${relativeChange} ${direction} · ${absoluteChange}`;
}

function getDetectorOutcome(item, detector) {
  const flag = detector === 'z-score'
    ? item?.zScoreAnomaly
    : detector === 'isolation-forest'
      ? item?.isolationForestAnomaly
      : item?.isAnomaly;
  if (typeof flag !== 'boolean') {
    return null;
  }

  const severity = detector === 'z-score'
    ? item.zScoreSeverity
    : detector === 'isolation-forest'
      ? item.isolationForestSeverity
      : item.detectedSeverity;
  return { flagged: flag, severity };
}

function TelemetryTooltip({ active, payload, label, service, metric }) {
  if (!active || !payload?.length) return null;
  const point = payload.find((entry) => entry.dataKey === 'value')?.payload ||
    payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="chart-tooltip">
      <div><strong>Time:</strong> {formatTimestamp(label)}</div>
      <div><strong>Service:</strong> {formatServiceName(service)}</div>
      <div><strong>Metric:</strong> {metric}</div>
      <div><strong>Value:</strong> {Number(point.value).toFixed(2)}</div>
      <div><strong>Unit:</strong> {getMetricUnit(metric)}</div>
      <div><strong>Detector:</strong> {point.detectorName}</div>
      <div><strong>Detector status:</strong> {point.detectorStatus}</div>
    </div>
  );
}

function formatMethodName(method) {
  const names = {
    'severity-only': 'Severity Only',
    'severity-plus-timing': 'Severity + Timing',
    'full-rca': 'Full-RCA',
    'severity-timing-dependency':
      'Severity + Timing + Dependency'
  };

  return names[method] || method;
}

function formatServiceName(service) {
  if (!service) {
    return 'Not available';
  }

  return service
    .split('-')
    .map(
      (word) => ACRONYMS[word.toLowerCase()] ||
        word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(' ');
}

function formatDetectorName(detector) {
  const names = {
    threshold: 'Threshold',
    'z-score': 'Z-Score',
    'isolation-forest': 'Isolation Forest'
  };
  return names[detector] || detector || 'Not available';
}

function formatShortId(id) {
  if (id == null) {
    return '—';
  }
  const value = String(id);
  return value.length > 12 ? `${value.slice(0, 8)}…` : value;
}

function formatAuditAction(actionType) {
  return String(actionType || '')
    .split('_')
    .map((word) => ACRONYMS[word.toLowerCase()] || (
      word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
    ))
    .join(' ');
}

function getPrimaryTelemetry(scenario) {
  const rootCause = scenario?.groundTruthRootCause || scenario?.rootCause;
  const configuredTelemetry = scenario?.telemetry?.find((item) =>
    item.service === rootCause &&
    PREDICTION_METRICS.includes(item.metric_name ?? item.metricName)
  ) || scenario?.telemetry?.find((item) =>
    item.service && PREDICTION_METRICS.includes(item.metric_name ?? item.metricName)
  );
  if (configuredTelemetry) {
    return {
      service: configuredTelemetry.service,
      metric_name: configuredTelemetry.metric_name ?? configuredTelemetry.metricName
    };
  }

  const primaryMetricByFaultType = {
    cpu_saturation: 'cpu_usage',
    memory_pressure: 'memory_usage',
    database_slowdown: 'latency_ms',
    database_connection_exhaustion: 'latency_ms',
    packet_loss: 'packet_loss',
    service_crash: 'latency_ms',
    auth_cpu_saturation: 'cpu_usage',
    frontend_error_spike: 'error_rate',
    payment_latency: 'latency_ms',
    hidden_network_packet_loss: 'packet_loss',
    order_error_storm: 'error_rate'
  };
  const metric = primaryMetricByFaultType[scenario?.faultType];
  return rootCause && metric ? { service: rootCause, metric_name: metric } : null;
}

function getScenarioForRun(run, scenarios) {
  const scenarioId = run?.scenarioId || run?.scenario?.id || run?.scenario?.scenarioId;
  const scenarioName = run?.scenarioName || run?.scenario?.name || run?.scenario;
  return scenarios.find((scenario) =>
    scenario.id === scenarioId || scenario.name === scenarioName
  );
}

function severityClass(severity) {
  if (severity === 'critical') {
    return 'severity-critical';
  }

  if (severity === 'warning') {
    return 'severity-warning';
  }

  return 'severity-info';
}

const INITIAL_ERRORS = {
  scenarios: '',
  topology: '',
  telemetry: '',
  alerts: '',
  incidents: '',
  runs: '',
  runDetail: '',
  run: '',
  predictions: '',
  predictionCreate: '',
  remediation: '',
  audit: '',
  evaluations: '',
  evaluationDetail: '',
  evaluationSubmit: '',
  correlationSettings: '',
  correlationSettingsSave: ''
};

function sameId(first, second) {
  return first != null && second != null && String(first) === String(second);
}

function formatTimestamp(timestamp) {
  if (!timestamp || !Number.isFinite(new Date(timestamp).getTime())) {
    return 'Time not available';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(timestamp));
}

function formatTimestampWithSeconds(timestamp) {
  if (!timestamp || !Number.isFinite(new Date(timestamp).getTime())) {
    return 'Time not available';
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(new Date(timestamp));
}

function formatAuditTimestamp(timestamp) {
  if (!timestamp || !Number.isFinite(new Date(timestamp).getTime())) {
    return 'Time not available';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(new Date(timestamp));
}

function formatChartTime(timestamp) {
  if (!Number.isFinite(Number(timestamp))) {
    return 'Time unavailable';
  }
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(Number(timestamp)));
}

function formatPercent(value) {
  return value != null && value !== '' && Number.isFinite(Number(value))
    ? `${(Number(value) * 100).toFixed(1)}%`
    : '—';
}

function formatFixed3(value) {
  return value != null && value !== '' && Number.isFinite(Number(value))
    ? Number(value).toFixed(3)
    : '—';
}

function getTimestampRange(evidence) {
  const timestamps = evidence
    .map((item) => new Date(item.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((first, second) => first - second);

  if (timestamps.length === 0) {
    return 'Time range unavailable';
  }

  const first = formatTimestamp(timestamps[0]);
  const last = formatTimestamp(timestamps[timestamps.length - 1]);
  return first === last ? first : `${first} to ${last}`;
}

async function requestJson(path, options) {
  const response = await fetch(apiUrl(path), options);

  if (!response.ok) {
    const message = await response.text();
    const error = new Error(message || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }

  return response.json();
}

function getLinkedAlerts(incident, alerts) {
  const linkedIds = new Set(
    (Array.isArray(incident?.alertIds) ? incident.alertIds : []).map(String)
  );

  return alerts.filter((alert) =>
    linkedIds.has(String(alert.id)) || sameId(alert.incidentId, incident?.id)
  );
}

function getIncidentEvidence(incident, linkedAlerts) {
  const alertById = new Map(linkedAlerts.map((alert) => [String(alert.id), alert]));
  const incidentRecords = Array.isArray(incident?.alertEvidence)
    ? incident.alertEvidence
    : [];
  const records = incidentRecords.length > 0
    ? incidentRecords
    : linkedAlerts.flatMap((alert) =>
        (Array.isArray(alert.evidence) ? alert.evidence : []).map((evidence) => ({
          alertId: alert.id,
          evidence
        }))
      );

  return records.map((record, index) => {
    const alert = alertById.get(String(record.alertId));
    const original = record.evidence && typeof record.evidence === 'object'
      ? record.evidence
      : {};
    const payload = original.evidence && typeof original.evidence === 'object'
      ? original.evidence
      : original;

    return {
      key: `${record.alertId ?? alert?.id ?? 'evidence'}-${index}`,
      alertId: record.alertId ?? alert?.id,
      service: payload.service ?? original.service ?? alert?.service,
      metricName:
        payload.metric_name ?? payload.metricName ??
        original.metric_name ?? original.metricName ?? alert?.metricName,
      metricValue:
        payload.metric_value ?? payload.metricValue ?? payload.value ??
        original.metric_value ?? original.metricValue ?? alert?.metricValue,
      severity: payload.severity ?? original.severity ?? alert?.severity,
      timestamp: payload.timestamp ?? original.timestamp ?? alert?.timestamp,
      message:
        payload.log_message ?? payload.logMessage ??
        original.log_message ?? original.logMessage ?? '',
      occurrenceCount: alert?.occurrenceCount
    };
  });
}

function getObservedServices(evidence, linkedAlerts) {
  return [...new Set([
    ...evidence.map((item) => item.service),
    ...linkedAlerts.map((alert) => alert.service)
  ].filter(Boolean))];
}

const INCIDENT_SEVERITY_ORDER = {
  critical: 3,
  warning: 2,
  info: 1
};

function getIncidentSeverity(incident, linkedAlerts) {
  const severities = [
    incident.severity,
    ...linkedAlerts.map((alert) => alert.latestSeverity || alert.severity),
    ...(incident.alertEvidence || []).map((item) =>
      item.evidence?.severity || item.severity
    )
  ].filter(Boolean).map((value) => String(value).toLowerCase());
  return severities.sort(
    (first, second) =>
      (INCIDENT_SEVERITY_ORDER[second] || 0) -
      (INCIDENT_SEVERITY_ORDER[first] || 0)
  )[0] || 'unknown';
}

function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    mediaQuery.addEventListener('change', updatePreference);
    return () => mediaQuery.removeEventListener('change', updatePreference);
  }, []);

  return prefersReducedMotion;
}

function App() {
  const prefersReducedMotion = usePrefersReducedMotion();
  const [activeView, setActiveView] = useState('overview');
  const [serviceHealth, setServiceHealth] = useState(null);
  const [serviceHealthError, setServiceHealthError] = useState('');
  const [selectedDetector, setSelectedDetector] = useState('threshold');
  const [seed, setSeed] = useState('20261003');
  const [scenarios, setScenarios] = useState([]);
  const [topology, setTopology] = useState({ components: [], dependencies: [] });
  const [telemetry, setTelemetry] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [runs, setRuns] = useState([]);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [showAllRuns, setShowAllRuns] = useState(false);
  const [loadingRunDetail, setLoadingRunDetail] = useState(false);
  const [runDetailRefresh, setRunDetailRefresh] = useState(0);
  const [predictions, setPredictions] = useState([]);
  const [selectedPredictionService, setSelectedPredictionService] = useState('');
  const [selectedPredictionMetric, setSelectedPredictionMetric] = useState('');
  const [selectedTrendService, setSelectedTrendService] = useState('');
  const [selectedTrendMetric, setSelectedTrendMetric] = useState('');
  const [anomaliesOnly, setAnomaliesOnly] = useState(false);
  const [loadingPredictions, setLoadingPredictions] = useState(false);
  const [creatingPrediction, setCreatingPrediction] = useState(false);
  const [evaluationBatches, setEvaluationBatches] = useState([]);
  const [selectedEvaluationId, setSelectedEvaluationId] = useState(null);
  const [selectedEvaluation, setSelectedEvaluation] = useState(null);
  const [selectedEvaluationDetector, setSelectedEvaluationDetector] = useState('');
  const [loadingEvaluationDetail, setLoadingEvaluationDetail] = useState(false);
  const [submittingEvaluation, setSubmittingEvaluation] = useState(false);
  const [evaluationScenarioIds, setEvaluationScenarioIds] = useState([]);
  const [evaluationDetectors, setEvaluationDetectors] = useState(['threshold', 'z-score']);
  const [evaluationRcaMethods, setEvaluationRcaMethods] = useState([
    'severity-only',
    'severity-plus-timing',
    'severity-timing-dependency',
    'full-rca'
  ]);
  const [evaluationRepetitions, setEvaluationRepetitions] = useState('2');
  const [evaluationSeedStart, setEvaluationSeedStart] = useState('1000');
  const [correlationSettings, setCorrelationSettings] = useState({
    incidentWindowSeconds: 60,
    maxAlertsPerIncident: 100,
    deduplicationWindowSeconds: 60,
    dependencyPathsInfluenceGrouping: true
  });
  const [savingCorrelationSettings, setSavingCorrelationSettings] = useState(false);
  const [selectedScenario, setSelectedScenario] = useState('DATABASE_HIDDEN_CASCADE_001');
  const [topologyDirection, setTopologyDirection] = useState('propagation');
  const [rcaTab, setRcaTab] = useState('single');
  const [selectedIncidentId, setSelectedIncidentId] = useState(null);
  const [incidentFiltersOpen, setIncidentFiltersOpen] = useState(false);
  const [incidentSearch, setIncidentSearch] = useState('');
  const [incidentStatusFilter, setIncidentStatusFilter] = useState('');
  const [incidentSeverityFilter, setIncidentSeverityFilter] = useState('');
  const [incidentScenarioFilter, setIncidentScenarioFilter] = useState('');
  const [incidentDetectorFilter, setIncidentDetectorFilter] = useState('');
  const [incidentServiceFilter, setIncidentServiceFilter] = useState('');
  const [incidentFromFilter, setIncidentFromFilter] = useState('');
  const [incidentToFilter, setIncidentToFilter] = useState('');
  const [incidentSort, setIncidentSort] = useState('newest');
  const [remediationBundle, setRemediationBundle] = useState(null);
  const [loadingRemediation, setLoadingRemediation] = useState(false);
  const [remediationAction, setRemediationAction] = useState('');
  const [remediationMessage, setRemediationMessage] = useState('');
  const [remediationBeforeSnapshot, setRemediationBeforeSnapshot] = useState(null);
  const [telemetryJumpTarget, setTelemetryJumpTarget] = useState(null);
  const [auditEntries, setAuditEntries] = useState([]);
  const [auditFocusIncidentId, setAuditFocusIncidentId] = useState(null);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditFrom, setAuditFrom] = useState('');
  const [auditTo, setAuditTo] = useState('');
  const [auditOffset, setAuditOffset] = useState(0);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditRefresh, setAuditRefresh] = useState(0);
  const [latestRun, setLatestRun] = useState(null);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [runningScenario, setRunningScenario] = useState(false);
  const [requestErrors, setRequestErrors] = useState(INITIAL_ERRORS);
  const [announcement, setAnnouncement] = useState('Loading dashboard data.');
  const runLock = useRef(false);

  useEffect(() => {
    let active = true;

    async function loadInitialData() {
      const resources = [
        ['scenarios', '/api/scenarios', setScenarios],
        ['topology', '/api/topology', setTopology],
        ['telemetry', '/api/telemetry', setTelemetry],
        ['alerts', '/api/alerts', setAlerts],
        ['incidents', '/api/incidents', setIncidents],
        ['runs', '/api/runs?limit=500', setRuns],
        ['evaluations', '/api/evaluation/runs', setEvaluationBatches],
        ['correlationSettings', '/api/correlation/settings', setCorrelationSettings]
      ];

      await Promise.all(resources.map(async ([key, path, setter]) => {
        try {
          const data = await requestJson(path);
          if (key === 'topology') {
            if (!Array.isArray(data.components) || !Array.isArray(data.dependencies)) {
              throw new Error('The topology response has an unexpected shape.');
            }
          } else if (key === 'correlationSettings') {
            if (!data || typeof data !== 'object' ||
                !Number.isFinite(data.incidentWindowSeconds) ||
                !Number.isFinite(data.deduplicationWindowSeconds) ||
                !Number.isFinite(data.maxAlertsPerIncident) ||
                typeof data.dependencyPathsInfluenceGrouping !== 'boolean') {
              throw new Error('The correlation settings response has an unexpected shape.');
            }
          } else if (!Array.isArray(data)) {
            throw new Error(`The ${key} response was not an array.`);
          }

          if (active) {
            setter(data);
            setRequestErrors((current) => ({ ...current, [key]: '' }));
            if (key === 'scenarios' && data.length > 0) {
              setSelectedScenario((current) =>
                data.some((scenario) => scenario.id === current)
                  ? current
                  : data[0].id
              );
            }
          }
        } catch (error) {
          if (active) {
            setRequestErrors((current) => ({
              ...current,
              [key]: error.message || `Could not load ${key}.`
            }));
          }
        }
      }));

      if (active) {
        setLoadingInitial(false);
        setAnnouncement('Dashboard data loaded.');
      }
    }

    loadInitialData();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    requestJson('/api/health')
      .then((health) => {
        if (active) {
          setServiceHealth(health);
          setServiceHealthError('');
        }
      })
      .catch((error) => {
        if (active) {
          setServiceHealth(null);
          setServiceHealthError(error.message || 'Health status could not be loaded.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedEvaluationId == null && evaluationBatches.length > 0) {
      setSelectedEvaluationId(evaluationBatches[0].evaluationId);
    }
  }, [evaluationBatches, selectedEvaluationId]);

  useEffect(() => {
    if (!selectedEvaluationId) {
      setSelectedEvaluation(null);
      setLoadingEvaluationDetail(false);
      return undefined;
    }

    let active = true;
    let pollTimer;
    setLoadingEvaluationDetail(true);
    setRequestErrors((current) => ({ ...current, evaluationDetail: '' }));

    async function loadEvaluation() {
      try {
        const batch = await requestJson(
          `/api/evaluation/ablation/${encodeURIComponent(selectedEvaluationId)}`
        );
        if (!active) {
          return;
        }
        setSelectedEvaluation(batch);
        setEvaluationBatches((current) => [
          batch,
          ...current.filter((item) => item.evaluationId !== batch.evaluationId)
        ]);
        setRequestErrors((current) => ({ ...current, evaluationDetail: '' }));
        setLoadingEvaluationDetail(false);
        if (batch.status === 'queued' || batch.status === 'running') {
          pollTimer = window.setTimeout(loadEvaluation, 800);
        }
      } catch (error) {
        if (active) {
          setRequestErrors((current) => ({
            ...current,
            evaluationDetail: error.message || 'Could not load evaluation results.'
          }));
          setLoadingEvaluationDetail(false);
        }
      }
    }

    loadEvaluation();
    return () => {
      active = false;
      window.clearTimeout(pollTimer);
    };
  }, [selectedEvaluationId]);

  useEffect(() => {
    if (selectedRunId == null && runs.length > 0) {
      setSelectedRunId(runs[0].runId);
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    if (!selectedRunId) {
      setPredictions([]);
      setLoadingPredictions(false);
      return undefined;
    }

    let active = true;
    setLoadingPredictions(true);
    setRequestErrors((current) => ({ ...current, predictions: '' }));
    requestJson(`/api/predictions?runId=${encodeURIComponent(selectedRunId)}`)
      .then((data) => {
        if (!Array.isArray(data)) {
          throw new Error('The predictions response was not an array.');
        }
        if (active) {
          setPredictions(data);
          setRequestErrors((current) => ({ ...current, predictions: '' }));
        }
      })
      .catch((error) => {
        if (active) {
          setRequestErrors((current) => ({
            ...current,
            predictions: error.message || 'Could not load degradation estimates.'
          }));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingPredictions(false);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedRunId]);

  useEffect(() => {
    if (!selectedRunId) {
      setLatestRun(null);
      setLoadingRunDetail(false);
      return undefined;
    }

    let active = true;
    setLatestRun(null);
    setLoadingRunDetail(true);
    setRequestErrors((current) => ({ ...current, runDetail: '' }));
    requestJson(`/api/runs/${encodeURIComponent(selectedRunId)}`)
      .then((data) => {
        if (!active) {
          return;
        }
        setLatestRun(data);
        setRequestErrors((current) => ({ ...current, runDetail: '' }));
        if (data.incident?.id != null) {
          setSelectedIncidentId(String(data.incident.id));
        }
      })
      .catch((error) => {
        if (active) {
          setRequestErrors((current) => ({
            ...current,
            runDetail: error.message || 'Could not load scenario run.'
          }));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingRunDetail(false);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedRunId, runDetailRefresh]);

  const incidentFilterOptions = useMemo(() => {
    const services = new Set();
    const scenariosForFilter = new Set();
    const detectors = new Set();
    incidents.forEach((incident) => {
      const linked = getLinkedAlerts(incident, alerts);
      getObservedServices(getIncidentEvidence(incident, linked), linked)
        .forEach((service) => services.add(service));
      const scenarioId = incident.scenarioId || incident.evaluation?.scenarioId;
      if (scenarioId) scenariosForFilter.add(scenarioId);
      const detector = incident.selectedDetector || incident.detector ||
        linked.find((alert) => alert.selectedDetector || alert.detector)?.selectedDetector ||
        linked.find((alert) => alert.detector)?.detector;
      if (detector) detectors.add(detector);
    });
    return {
      services: [...services].sort(),
      scenarios: [...scenariosForFilter].sort(),
      detectors: [...detectors].sort()
    };
  }, [incidents, alerts]);

  const orderedIncidents = useMemo(() => {
    const search = incidentSearch.trim().toLowerCase();
    const from = incidentFromFilter ? new Date(incidentFromFilter).getTime() : null;
    const to = incidentToFilter ? new Date(incidentToFilter).getTime() : null;
    const matching = incidents.filter((incident) => {
      const linked = getLinkedAlerts(incident, alerts);
      const evidence = getIncidentEvidence(incident, linked);
      const services = getObservedServices(evidence, linked);
      const severity = getIncidentSeverity(incident, linked);
      const scenarioId = incident.scenarioId || incident.evaluation?.scenarioId || '';
      const detector = incident.selectedDetector || incident.detector ||
        linked.find((alert) => alert.selectedDetector || alert.detector)?.selectedDetector ||
        linked.find((alert) => alert.detector)?.detector || '';
      const incidentTime = new Date(
        incident.startedAt || incident.createdAt || incident.latestAlertAt || 0
      ).getTime();
      const linkedRunIds = [
        incident.runId,
        ...(incident.alertEvidence || []).map((item) => {
          const payload = item.evidence?.evidence || item.evidence || {};
          return payload.runId || item.runId;
        })
      ].filter(Boolean).map(String);
      const searchable = [
        incident.id,
        incident.title,
        incident.runId,
        ...linkedRunIds,
        ...services,
        ...linked.map((alert) => alert.alertType || alert.alert_type || ''),
        ...linked.map((alert) => alert.metricName || alert.metric_name || ''),
        ...evidence.map((item) => item.service || ''),
        ...evidence.map((item) => item.metricName || '')
      ].join(' ').toLowerCase();

      return (!incidentStatusFilter ||
          String(incident.status || '').toLowerCase() === incidentStatusFilter) &&
        (!incidentSeverityFilter || severity === incidentSeverityFilter) &&
        (!incidentScenarioFilter || scenarioId === incidentScenarioFilter) &&
        (!incidentDetectorFilter || detector === incidentDetectorFilter) &&
        (!incidentServiceFilter || services.includes(incidentServiceFilter)) &&
        (from === null || (Number.isFinite(incidentTime) && incidentTime >= from)) &&
        (to === null || (Number.isFinite(incidentTime) && incidentTime <= to)) &&
        (!search || searchable.includes(search));
    });

    const linkedCount = (incident) =>
      getLinkedAlerts(incident, alerts).length ||
      new Set((incident.alertIds || []).map(String)).size;
    const timestamp = (incident) =>
      new Date(incident.startedAt || incident.createdAt || incident.latestAlertAt || 0).getTime();

    return matching.sort((first, second) => {
      if (incidentSort === 'oldest') return timestamp(first) - timestamp(second);
      if (incidentSort === 'severity') {
        const severityDifference =
          (INCIDENT_SEVERITY_ORDER[getIncidentSeverity(second, getLinkedAlerts(second, alerts))] || 0) -
          (INCIDENT_SEVERITY_ORDER[getIncidentSeverity(first, getLinkedAlerts(first, alerts))] || 0);
        if (severityDifference !== 0) return severityDifference;
      }
      if (incidentSort === 'alerts') {
        const countDifference = linkedCount(second) - linkedCount(first);
        if (countDifference !== 0) return countDifference;
      }
      return timestamp(second) - timestamp(first);
    });
  }, [
    incidents,
    alerts,
    incidentSearch,
    incidentStatusFilter,
    incidentSeverityFilter,
    incidentScenarioFilter,
    incidentDetectorFilter,
    incidentServiceFilter,
    incidentFromFilter,
    incidentToFilter,
    incidentSort
  ]);

  const incidentSummary = useMemo(() => {
    const latestRunIds = new Set(
      incidents.filter((incident) => sameId(incident.runId, latestRun?.runId))
        .map((incident) => String(incident.id))
    );
    if (latestRun?.incident?.id != null) {
      latestRunIds.add(String(latestRun.incident.id));
    }
    incidents.forEach((incident) => {
      const fromRunEvidence = (incident.alertEvidence || []).some((item) => {
        const payload = item.evidence?.evidence || item.evidence || {};
        return sameId(payload.runId || item.runId, latestRun?.runId);
      });
      if (latestRun?.runId && fromRunEvidence) {
        latestRunIds.add(String(incident.id));
      }
    });
    return {
      total: incidents.length,
      open: incidents.filter((incident) => String(incident.status).toLowerCase() === 'open').length,
      resolved: incidents.filter((incident) => String(incident.status).toLowerCase() === 'resolved').length,
      latestRun: latestRunIds.size
    };
  }, [incidents, latestRun]);
  const incidentDateRangeInvalid = Boolean(
    incidentFromFilter &&
    incidentToFilter &&
    new Date(incidentFromFilter).getTime() > new Date(incidentToFilter).getTime()
  );

  useEffect(() => {
    const existsInPersistedData = incidents.some((incident) =>
      sameId(incident.id, selectedIncidentId)
    );
    const existsInLatestRun = sameId(latestRun?.incident?.id, selectedIncidentId);

    if (selectedIncidentId != null && (existsInPersistedData || existsInLatestRun)) {
      return;
    }

    if (latestRun?.incident?.id != null) {
      setSelectedIncidentId(String(latestRun.incident.id));
      return;
    }

    setSelectedIncidentId(
      orderedIncidents.length > 0 ? String(orderedIncidents[0].id) : null
    );
  }, [incidents, latestRun, orderedIncidents, selectedIncidentId]);

  const selectedScenarioData = scenarios.find(
    (scenario) => scenario.id === selectedScenario
  );
  const predictionTelemetry = useMemo(() =>
    sameId(latestRun?.runId, selectedRunId)
      ? latestRun.telemetryRecords || latestRun.telemetry || []
      : [],
  [latestRun, selectedRunId]);
      const trendChoices = useMemo(() => {
        const choices = new Map();
        predictionTelemetry.forEach((item) => {
          const metric = item.metric_name ?? item.metricName;
          if (!item.service || !metric) {
            return;
          }
          choices.set(`${item.service}\u0000${metric}`, {
            service: item.service,
            metric
          });
        });
        return [...choices.values()].sort((first, second) =>
          first.service.localeCompare(second.service) ||
          first.metric.localeCompare(second.metric)
        );
      }, [predictionTelemetry]);
      const trendServices = useMemo(() =>
        [...new Set(trendChoices.map((choice) => choice.service))],
      [trendChoices]);
      const trendMetrics = useMemo(() =>
        trendChoices
          .filter((choice) => choice.service === selectedTrendService)
          .map((choice) => choice.metric),
      [trendChoices, selectedTrendService]);
      const selectedDetectorFlags = useMemo(() => {
        const selectedDetector = latestRun?.selectedDetector;
        const source = selectedDetector === 'z-score'
          ? (latestRun?.zScoreTelemetry || [])
          : selectedDetector === 'isolation-forest'
            ? (latestRun?.isolationForestTelemetry || [])
            : (latestRun?.anomalyTelemetry || []);

        return new Map(source.map((item) => [
          String(item.id),
          getDetectorOutcome(item, selectedDetector)
        ]));
      }, [latestRun]);
  const predictionChoices = useMemo(() => {
    const choices = new Map();
    predictionTelemetry.forEach((item) => {
      const metric = item.metric_name ?? item.metricName;
      const value = item.metric_value ?? item.metricValue;
      if (!PREDICTION_METRICS.includes(metric) || value == null ||
          value === '' || !Number.isFinite(Number(value))) {
        return;
      }
      const key = `${item.service}\u0000${metric}`;
      const existing = choices.get(key);
      choices.set(key, {
        service: item.service,
        metric,
        injectedFault: Boolean(item.isInjectedFault || existing?.injectedFault)
      });
    });
    return [...choices.values()].sort((first, second) =>
      Number(second.injectedFault) - Number(first.injectedFault) ||
      first.service.localeCompare(second.service) ||
      first.metric.localeCompare(second.metric)
    );
  }, [predictionTelemetry]);
  const predictionServices = useMemo(() =>
    [...new Set(predictionChoices.map((choice) => choice.service))],
  [predictionChoices]);
  const predictionMetrics = useMemo(() =>
    predictionChoices
      .filter((choice) => choice.service === selectedPredictionService)
      .map((choice) => choice.metric),
  [predictionChoices, selectedPredictionService]);
  const visiblePredictions = predictions.filter((prediction) =>
    prediction.service === selectedPredictionService &&
    prediction.metric === selectedPredictionMetric
  );
  const trendChartData = useMemo(() =>
    predictionTelemetry
      .filter((item) =>
        item.service === selectedTrendService &&
        (item.metric_name ?? item.metricName) === selectedTrendMetric
      )
      .map((item) => {
        const timestamp = new Date(item.timestamp || '').getTime();
        const rawValue = item.metric_value ?? item.metricValue;
        const value = rawValue == null || rawValue === '' ? NaN : Number(rawValue);
        const selectedDetector = latestRun?.selectedDetector || 'threshold';
        const detectorResult = selectedDetectorFlags.get(String(item.id));
        const detectorFlag = detectorResult?.flagged === true;
        const detectorLabel = selectedDetector === 'z-score'
          ? 'Z-score'
          : selectedDetector === 'isolation-forest'
            ? 'Isolation Forest'
            : 'Threshold';
        return {
          id: item.id,
          timestamp,
          value,
          anomalyValue: detectorFlag ? value : null,
          anomalySeverity: detectorResult?.severity,
          detectorName: detectorLabel,
          detectorStatus: !detectorResult
            ? 'Not evaluated'
            : detectorFlag
              ? 'Flagged anomaly'
              : 'Not flagged'
        };
      })
      .filter((item) => Number.isFinite(item.timestamp) && Number.isFinite(item.value))
      .sort((first, second) => first.timestamp - second.timestamp),
  [
    predictionTelemetry,
    selectedTrendService,
    selectedTrendMetric,
    selectedDetectorFlags,
    latestRun?.selectedDetector
  ]);
  const trendMetricSampleCount = predictionTelemetry.filter((item) =>
    item.service === selectedTrendService &&
    (item.metric_name ?? item.metricName) === selectedTrendMetric
  ).length;
  const trendMissingSampleCount = Math.max(
    0,
    trendMetricSampleCount - trendChartData.length
  );

  useEffect(() => {
    if (predictionServices.length === 0) {
      setSelectedPredictionService('');
      setSelectedPredictionMetric('');
      return;
    }
    if (!predictionServices.includes(selectedPredictionService)) {
      setSelectedPredictionService(
        predictionChoices[0].service
      );
    }
  }, [predictionChoices, predictionServices, selectedPredictionService]);

  useEffect(() => {
    if (trendServices.length === 0) {
      setSelectedTrendService('');
      setSelectedTrendMetric('');
      return;
    }
    if (!trendServices.includes(selectedTrendService)) {
      setSelectedTrendService(trendServices[0]);
    }
  }, [trendServices, selectedTrendService]);

  useEffect(() => {
    if (!trendMetrics.includes(selectedTrendMetric)) {
      setSelectedTrendMetric(trendMetrics[0] || '');
    }
  }, [trendMetrics, selectedTrendMetric]);

  useEffect(() => {
    if (!predictionMetrics.includes(selectedPredictionMetric)) {
      setSelectedPredictionMetric(predictionMetrics[0] || '');
    }
  }, [predictionMetrics, selectedPredictionMetric]);

  useEffect(() => {
    const run = runs.find((item) => sameId(item.runId, selectedRunId)) ||
      (sameId(latestRun?.runId, selectedRunId) ? latestRun : null);
    const primaryTelemetry = getPrimaryTelemetry(
      getScenarioForRun(run, scenarios) || run?.scenario
    );
    if (!primaryTelemetry) {
      return;
    }

    setSelectedTrendService(primaryTelemetry.service);
    setSelectedTrendMetric(primaryTelemetry.metric_name);
    if (PREDICTION_METRICS.includes(primaryTelemetry.metric_name)) {
      setSelectedPredictionService(primaryTelemetry.service);
      setSelectedPredictionMetric(primaryTelemetry.metric_name);
    }
  }, [selectedRunId, runs, scenarios, latestRun]);

  useEffect(() => {
    const detailRunId = latestRun?.run?.runId || latestRun?.runId;
    if (!telemetryJumpTarget ||
        !sameId(telemetryJumpTarget.runId, selectedRunId) ||
        !sameId(detailRunId, telemetryJumpTarget.runId)) {
      return;
    }

    setSelectedTrendService(telemetryJumpTarget.service);
    setSelectedTrendMetric(telemetryJumpTarget.metric);
    setTelemetryJumpTarget(null);
  }, [telemetryJumpTarget, selectedRunId, latestRun]);

  const selectedRunIncident = sameId(latestRun?.runId, selectedRunId) &&
    sameId(latestRun?.incident?.id, selectedIncidentId)
    ? latestRun.incident
    : null;
  const selectedIncident = selectedRunIncident || incidents.find((incident) =>
    sameId(incident.id, selectedIncidentId)
  ) || (sameId(latestRun?.incident?.id, selectedIncidentId)
    ? latestRun.incident
    : null);

  useEffect(() => {
    if (!selectedIncidentId) {
      setRemediationBundle(null);
      setLoadingRemediation(false);
      return undefined;
    }

    let active = true;
    setLoadingRemediation(true);
    setRemediationBundle(null);
    setRemediationMessage('');
    setRemediationBeforeSnapshot(null);
    setRequestErrors((current) => ({ ...current, remediation: '' }));

    requestJson(`/api/incidents/${encodeURIComponent(selectedIncidentId)}/remediation`)
      .then((data) => {
        if (active) {
          setRemediationBundle(data);
          setRequestErrors((current) => ({ ...current, remediation: '' }));
        }
      })
      .catch((error) => {
        if (active) {
          if (error.status === 404) {
            setRemediationBundle(null);
            setRequestErrors((current) => ({ ...current, remediation: '' }));
          } else {
            setRequestErrors((current) => ({
              ...current,
              remediation: error.message || 'Could not load remediation details.'
            }));
          }
        }
      })
      .finally(() => {
        if (active) {
          setLoadingRemediation(false);
        }
      });

    return () => {
      active = false;
    };
  }, [selectedIncidentId]);

  useEffect(() => {
    const remediation = remediationBundle?.remediation;
    if (activeView === 'remediation' && remediation?.executedAt &&
        remediation.runId && !sameId(selectedRunId, remediation.runId)) {
      setSelectedRunId(remediation.runId);
    }
  }, [
    activeView,
    remediationBundle?.remediation,
    selectedRunId
  ]);

  useEffect(() => {
    if (!['audit', 'remediation'].includes(activeView)) {
      return undefined;
    }

    let active = true;
    const params = new URLSearchParams({
      limit: '50',
      offset: String(auditOffset)
    });
    if (activeView === 'remediation' && selectedIncidentId) {
      params.set('incidentId', String(selectedIncidentId));
    } else if (activeView === 'audit' && auditFocusIncidentId) {
      params.set('incidentId', String(auditFocusIncidentId));
    }
    if (auditActionFilter) params.set('actionType', auditActionFilter);
    if (auditFrom) params.set('from', new Date(auditFrom).toISOString());
    if (auditTo) params.set('to', new Date(auditTo).toISOString());

    setLoadingAudit(true);
    setRequestErrors((current) => ({ ...current, audit: '' }));
    requestJson(`/api/audit?${params.toString()}`)
      .then((data) => {
        if (!data || !Array.isArray(data.entries) ||
            typeof data.hasMore !== 'boolean') {
          throw new Error('The audit response has an unexpected shape.');
        }
        if (active) {
          setAuditEntries(data.entries);
          setAuditHasMore(data.hasMore);
          setRequestErrors((current) => ({ ...current, audit: '' }));
        }
      })
      .catch((error) => {
        if (active) {
          setRequestErrors((current) => ({
            ...current,
            audit: error.message || 'Could not load audit history.'
          }));
        }
      })
      .finally(() => {
        if (active) setLoadingAudit(false);
      });

    return () => {
      active = false;
    };
  }, [
    selectedIncidentId,
    activeView,
    auditActionFilter,
    auditFrom,
    auditTo,
    auditOffset,
    auditRefresh,
    auditFocusIncidentId
  ]);

  const selectedIncidentAlerts = selectedRunIncident && Array.isArray(latestRun.alerts)
    ? latestRun.alerts
    : alerts;
  const linkedAlerts = selectedIncident
    ? getLinkedAlerts(selectedIncident, selectedIncidentAlerts)
    : [];
  const incidentEvidence = selectedIncident
    ? getIncidentEvidence(selectedIncident, linkedAlerts)
    : [];
  const observedServices = getObservedServices(incidentEvidence, linkedAlerts);
  const alertCount = selectedIncident
    ? new Set([
        ...(selectedIncident.alertIds || []).map(String),
        ...linkedAlerts.map((alert) => String(alert.id))
      ]).size
    : 0;
  const incidentRawAlertCount = selectedIncident
    ? Number(selectedIncident.rawAlertCount ?? incidentEvidence.length)
    : 0;
  const incidentGroupedAlertCount = selectedIncident
    ? Number(selectedIncident.groupedAlertCount ?? alertCount)
    : 0;
  const incidentDuplicateSuppressedCount = selectedIncident
    ? Number(selectedIncident.duplicateSuppressedCount ?? Math.max(
        incidentRawAlertCount - incidentGroupedAlertCount,
        0
      ))
    : 0;
  const dependencyRanking = Array.isArray(
    selectedIncident?.rca?.dependencyAware?.ranking
  ) ? selectedIncident.rca.dependencyAware.ranking : [];
  const orderedRanking = [...dependencyRanking].sort(
    (first, second) => Number(first.rank) - Number(second.rank)
  );
  const relevantDependencies = topology.dependencies.filter((edge) =>
    observedServices.includes(edge.dependent) ||
    observedServices.includes(edge.dependency)
  );
  const leadingRcaCandidate = orderedRanking[0]?.service || null;
  const graphFocalServices = new Set([
    ...observedServices,
    ...(leadingRcaCandidate ? [leadingRcaCandidate] : [])
  ]);
  const graphDependencies = topology.dependencies.filter((edge) =>
    graphFocalServices.has(edge.dependent) || graphFocalServices.has(edge.dependency)
  );
  const graphServices = new Set(graphFocalServices);
  graphDependencies.forEach((edge) => {
    graphServices.add(edge.dependent);
    graphServices.add(edge.dependency);
  });
  const graphLayout = {
    frontend: { x: 25, y: 65 },
    'api-gateway': { x: 195, y: 65 },
    'authentication-service': { x: 365, y: 25 },
    'network-link': { x: 365, y: 135 },
    'order-service': { x: 535, y: 65 },
    'database-service': { x: 705, y: 25 },
    'payment-service': { x: 705, y: 125 }
  };
  const graphComponents = topology.components.filter(
    (component) => graphServices.has(component.id)
  );
  const generatedTelemetryIds = new Set(
    (latestRun?.generatedTelemetry || latestRun?.telemetry || [])
      .map((item) => String(item.id))
  );
  const latestRunTelemetry = (latestRun?.telemetry || []).filter((item) =>
    generatedTelemetryIds.has(String(item.id))
  );
  const persistedRecoveryTelemetry = (latestRun?.telemetryRecords || []).filter((item) =>
    item.isRecoveryTelemetry &&
    !generatedTelemetryIds.has(String(item.id))
  );
  const selectedRunTelemetry = [...latestRunTelemetry, ...persistedRecoveryTelemetry];
  const selectedRunTelemetryRows = selectedRunTelemetry
    .map((item) => ({
      item,
      detectorResult: selectedDetectorFlags.get(String(item.id)),
      detected: Boolean(selectedDetectorFlags.get(String(item.id))?.flagged)
    }))
    .sort((first, second) =>
      Number(second.detected) - Number(first.detected) ||
      Number(Boolean(second.item.isInjectedFault)) - Number(Boolean(first.item.isInjectedFault)) ||
      new Date(first.item.timestamp || 0).getTime() -
        new Date(second.item.timestamp || 0).getTime()
    );
  const visibleScenarioTelemetryRows = anomaliesOnly
    ? selectedRunTelemetryRows.filter((row) => row.detected)
    : selectedRunTelemetryRows;
  const sortedTelemetry = [...telemetry].sort((first, second) =>
    new Date(second.timestamp || 0).getTime() -
    new Date(first.timestamp || 0).getTime()
  );
  const sortedAlerts = [...alerts].sort((first, second) =>
    new Date(second.lastSeen || second.timestamp || 0).getTime() -
    new Date(first.lastSeen || first.timestamp || 0).getTime()
  );
  const latestRunBelongsToIncident = sameId(latestRun?.incident?.id, selectedIncident?.id);
  const evaluationResults = latestRunBelongsToIncident && Array.isArray(latestRun.evaluation)
    ? latestRun.evaluation
    : [];
  const thresholdTelemetry = latestRun?.anomalyTelemetry || [];
  const zScoreTelemetry = latestRun?.zScoreTelemetry || [];
  const isolationForestTelemetry = latestRun?.isolationForestTelemetry || [];
  const isolationForestWarnings = latestRun?.isolationForestWarnings || [];
  const thresholdById = new Map(thresholdTelemetry.map((item) => [String(item.id), item]));
  const zScoreById = new Map(zScoreTelemetry.map((item) => [String(item.id), item]));
  const isolationForestById = new Map(
    isolationForestTelemetry.map((item) => [String(item.id), item])
  );
  const zScoreAnomalyCount = zScoreTelemetry.filter((item) => item.zScoreAnomaly).length;
  const thresholdAnomalyCount = thresholdTelemetry.filter((item) => item.isAnomaly).length;
  const isolationForestAnomalyCount = isolationForestTelemetry.filter(
    (item) => item.isolationForestAnomaly
  ).length;
  const evaluationAggregate = selectedEvaluation?.aggregateMetrics || {};
  const detectorEvaluationMetrics = Array.isArray(evaluationAggregate.detectorMetrics)
    ? evaluationAggregate.detectorMetrics
    : [];
  const bestDetectorMetric = detectorEvaluationMetrics
    .filter((metric) => Number.isFinite(Number(metric.f1Score)))
    .slice()
    .sort((first, second) => Number(second.f1Score) - Number(first.f1Score))[0];
  const detectorChartData = detectorEvaluationMetrics.map((metric) => ({
    detector: formatDetectorName(metric.detector),
    Precision: metric.precision,
    Recall: metric.recall,
    F1: metric.f1Score
  }));
  const hasDetectorChartData = detectorChartData.some((row) =>
    [row.Precision, row.Recall, row.F1]
      .some((value) => value != null && Number.isFinite(Number(value)))
  );
  const rcaEvaluationMetrics = Array.isArray(evaluationAggregate.rcaMetrics)
    ? evaluationAggregate.rcaMetrics
    : [];
  const bestRcaMetric = rcaEvaluationMetrics
    .filter((metric) => Number.isFinite(Number(metric.top1Accuracy)))
    .slice()
    .sort((first, second) =>
      Number(second.top1Accuracy) - Number(first.top1Accuracy) ||
      Number(second.meanReciprocalRank || 0) - Number(first.meanReciprocalRank || 0)
    )[0];
  const rcaChartDetectorOptions = [...new Set(
    rcaEvaluationMetrics.map((metric) => metric.detector).filter(Boolean)
  )].sort();
  const rcaChartDetector = rcaChartDetectorOptions.includes(selectedEvaluationDetector)
    ? selectedEvaluationDetector
    : rcaChartDetectorOptions[0] || '';
  const rcaChartData = rcaEvaluationMetrics
    .filter((metric) => metric.detector === rcaChartDetector)
    .map((metric) => ({
      method: formatMethodName(metric.method),
      top1Accuracy: metric.top1Accuracy,
      top3Accuracy: metric.top3Accuracy,
      meanReciprocalRank: metric.meanReciprocalRank
    }));
  const hasRcaChartData = rcaChartData.some((row) =>
    [row.top1Accuracy, row.top3Accuracy, row.meanReciprocalRank]
      .some((value) => value != null && Number.isFinite(Number(value)))
  );
  const alertCorrelationMetrics = evaluationAggregate.alertCorrelation || null;
  const hasAlertCorrelationData = Boolean(
    alertCorrelationMetrics &&
    Number.isFinite(Number(alertCorrelationMetrics.rawAlertCount)) &&
    Number.isFinite(Number(alertCorrelationMetrics.groupedIncidentCount)) &&
    Number(alertCorrelationMetrics.runCount) > 0
  );

  async function refreshPersistedIncidents() {
    const resources = [
      ['telemetry', '/api/telemetry', setTelemetry],
      ['alerts', '/api/alerts', setAlerts],
      ['incidents', '/api/incidents', setIncidents],
      ['runs', '/api/runs?limit=500', setRuns]
    ];

    const outcomes = await Promise.all(resources.map(async ([key, path, setter]) => {
      try {
        const data = await requestJson(path);
        if (!Array.isArray(data)) {
          throw new Error(`The ${key} response was not an array.`);
        }
        setter(data);
        setRequestErrors((current) => ({ ...current, [key]: '' }));
        return true;
      } catch (error) {
        setRequestErrors((current) => ({
          ...current,
          [key]: error.message || `Could not refresh ${key}.`
        }));
        return false;
      }
    }));

    return outcomes.every(Boolean);
  }

  async function createPrediction() {
    if (!selectedRunId || !selectedPredictionService || !selectedPredictionMetric) {
      return;
    }

    setCreatingPrediction(true);
    setRequestErrors((current) => ({ ...current, predictionCreate: '' }));
    try {
      const prediction = await requestJson('/api/predictions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId: selectedRunId,
          service: selectedPredictionService,
          metric: selectedPredictionMetric
        })
      });
      setPredictions((current) => [
        prediction,
        ...current.filter((item) => item.predictionId !== prediction.predictionId)
      ]);
      setAnnouncement(`A degradation estimate was created for ${formatServiceName(prediction.service)}.`);
    } catch (error) {
      setRequestErrors((current) => ({
        ...current,
        predictionCreate: error.message || 'Could not create a degradation estimate.'
      }));
    } finally {
      setCreatingPrediction(false);
    }
  }

  async function performRemediationAction(action) {
    if (remediationAction) {
      return;
    }
    if (action === 'execute' &&
        !window.confirm('Execute this simulated action and generate recovery telemetry? No real infrastructure will be changed.')) {
      return;
    }
    if (action === 'reject' &&
        !window.confirm('Reject this simulated remediation recommendation?')) {
      return;
    }

    const remediationId = remediationBundle?.remediation?.remediationId;
    if (action === 'execute') {
      setRemediationBeforeSnapshot({
        incidentId: String(selectedIncidentId),
        remediationId,
        incidentStatus: selectedIncident?.status ||
          remediationBundle?.incident?.status || null,
        remediationStatus: remediationBundle?.remediation?.status || null
      });
    }
    const path = action === 'recommend'
      ? `/api/incidents/${encodeURIComponent(selectedIncidentId)}/remediation/recommend`
      : `/api/remediations/${encodeURIComponent(remediationId)}/${action}`;
    setRemediationAction(action);
    setRemediationMessage('');
    setRequestErrors((current) => ({ ...current, remediation: '' }));
    try {
      const result = await requestJson(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operator: 'dashboard operator' })
      });
      const refreshed = action === 'execute'
        ? await requestJson(`/api/incidents/${encodeURIComponent(selectedIncidentId)}/remediation`)
        : result;
      setRemediationBundle(refreshed);
      const updatedIncident = result.incident || refreshed.incident;
      if (updatedIncident) {
        setLatestRun((current) =>
          sameId(current?.incident?.id, updatedIncident.id)
            ? { ...current, incident: updatedIncident }
            : current
        );
        setIncidents((current) => current.map((item) =>
          sameId(item.id, updatedIncident.id) ? { ...item, ...updatedIncident } : item
        ));
      }
      if (action === 'execute') {
        setTelemetry((current) => [
          ...(result.recoveryTelemetry ? [result.recoveryTelemetry] : []),
          ...current.filter((item) => item.id !== result.recoveryTelemetry?.id)
        ]);
        await refreshPersistedIncidents();
        const runId = result.remediation?.runId || remediationBundle?.remediation?.runId;
        if (runId) {
          if (sameId(selectedRunId, runId)) {
            setRunDetailRefresh((current) => current + 1);
          } else {
            setSelectedRunId(runId);
          }
        }
      }
      setRemediationMessage(action === 'recommend'
        ? 'Recommendation created; operator approval is required before execution.'
        : action === 'approve'
          ? 'Recommendation approved. Simulated execution is now available.'
          : action === 'reject'
            ? 'Recommendation rejected. No action was executed.'
            : `Simulated action completed; recovery ${result.recoveryResult?.recovered ? 'verified' : 'not verified'}.`);
      setAnnouncement(`Remediation ${action} action completed.`);
      setAuditRefresh((current) => current + 1);
    } catch (error) {
      setRequestErrors((current) => ({
        ...current,
        remediation: error.message || `Could not ${action} remediation.`
      }));
    } finally {
      setRemediationAction('');
    }
  }

  async function runScenario(event) {
    event.preventDefault();
    if (runLock.current || !selectedScenario || !Number.isFinite(Number(seed))) {
      return;
    }

    runLock.current = true;
    setRunningScenario(true);
    setRequestErrors((current) => ({ ...current, run: '' }));
    setAnnouncement('Scenario is running.');

    try {
      const responseData = await requestJson(
        `/api/scenarios/${selectedScenario}/run`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            detector: selectedDetector,
            seed: Number(seed),
            startedAt: new Date().toISOString()
          })
        }
      );

      setLatestRun(responseData);
      selectRun(responseData.runId, selectedScenario);
      if (responseData.incident?.id != null) {
        setSelectedIncidentId(String(responseData.incident.id));
      }

      const refreshed = await refreshPersistedIncidents();
      setAnnouncement(refreshed
        ? `Scenario completed. Run ${formatShortId(responseData.runId)} and incident ${formatShortId(responseData.incident?.id)} selected.`
        : 'Scenario completed, but some persisted run data could not be refreshed.');
    } catch (error) {
      const message = error.message || 'Scenario execution failed.';
      setRequestErrors((current) => ({ ...current, run: message }));
      setAnnouncement(`Scenario failed: ${message}`);
    } finally {
      runLock.current = false;
      setRunningScenario(false);
    }
  }

  async function startEvaluation(event) {
    event.preventDefault();
    if (submittingEvaluation || evaluationScenarioIds.length === 0 || evaluationDetectors.length === 0) {
      return;
    }

    setSubmittingEvaluation(true);
    setRequestErrors((current) => ({ ...current, evaluationSubmit: '' }));
    try {
      const batch = await requestJson('/api/evaluation/ablation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenarioIds: evaluationScenarioIds,
          detectors: evaluationDetectors,
          repetitions: Number(evaluationRepetitions),
          seedStart: Number(evaluationSeedStart),
          variants: evaluationRcaMethods
        })
      });
      setEvaluationBatches((current) => [
        batch,
        ...current.filter((item) => item.evaluationId !== batch.evaluationId)
      ]);
      setSelectedEvaluationId(batch.evaluationId);
      setAnnouncement(`Evaluation ${formatShortId(batch.evaluationId)} queued with ${batch.totalRuns} scenario runs.`);
    } catch (error) {
      setRequestErrors((current) => ({
        ...current,
        evaluationSubmit: error.message || 'Could not start evaluation.'
      }));
    } finally {
      setSubmittingEvaluation(false);
    }
  }

  async function saveCorrelationSettings(event) {
    event.preventDefault();
    setSavingCorrelationSettings(true);
    setRequestErrors((current) => ({ ...current, correlationSettingsSave: '' }));

    try {
      const saved = await requestJson('/api/correlation/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(correlationSettings)
      });
      setCorrelationSettings(saved);
    } catch (error) {
      setRequestErrors((current) => ({
        ...current,
        correlationSettingsSave: error.message || 'Could not save correlation settings.'
      }));
    } finally {
      setSavingCorrelationSettings(false);
    }
  }

  function toggleSelection(value, values, setValues) {
    setValues(values.includes(value)
      ? values.filter((item) => item !== value)
      : [...values, value]);
  }

  function applyScenarioTelemetryDefaults(scenario) {
    const primaryTelemetry = getPrimaryTelemetry(scenario);
    if (!primaryTelemetry) {
      return;
    }

    setSelectedTrendService(primaryTelemetry.service);
    setSelectedTrendMetric(primaryTelemetry.metric_name);
    if (PREDICTION_METRICS.includes(primaryTelemetry.metric_name)) {
      setSelectedPredictionService(primaryTelemetry.service);
      setSelectedPredictionMetric(primaryTelemetry.metric_name);
    }
  }

  function selectScenario(scenarioId) {
    setSelectedScenario(scenarioId);
    applyScenarioTelemetryDefaults(
      scenarios.find((scenario) => scenario.id === scenarioId)
    );
  }

  function selectRun(runId, scenarioFallbackId) {
    setSelectedRunId(runId || null);
    setAnomaliesOnly(false);
    const run = runs.find((item) => sameId(item.runId, runId)) ||
      (sameId(latestRun?.runId, runId) ? latestRun : null);
    const scenario = getScenarioForRun(run, scenarios) ||
      scenarios.find((item) => item.id === scenarioFallbackId);
    applyScenarioTelemetryDefaults(scenario);
  }

  function renderRequestError(key, label) {
    if (!requestErrors[key]) {
      return null;
    }

    return <p className="request-error" role="alert">{label}: {requestErrors[key]}</p>;
  }

  const activeViewDetails = DASHBOARD_VIEWS.find((view) => view.id === activeView);
  const latestPersistedRun = runs[0] || null;
  const activeSummaryRun = runs.find((run) => sameId(run.runId, selectedRunId)) ||
    latestPersistedRun ||
    latestRun;
  const activeSummaryScenario = getScenarioForRun(activeSummaryRun, scenarios) ||
    (sameId(latestRun?.runId, activeSummaryRun?.runId)
      ? getScenarioForRun(latestRun, scenarios)
      : selectedScenarioData);
  const activeSummaryIncident = incidents.find((incident) =>
    sameId(incident.id, activeSummaryRun?.incidentId)
  ) || (sameId(latestRun?.runId, activeSummaryRun?.runId)
    ? latestRun?.incident
    : null);
  const activeSummaryRanking = activeSummaryIncident?.rca?.dependencyAware?.ranking
    ?.slice()
    .sort((first, second) => Number(first.rank) - Number(second.rank));
  const activeSummaryRootCause = activeSummaryRanking?.[0]?.service ||
    activeSummaryIncident?.rootCause ||
    'Not available';
  const latestRunIncident = incidents.find((incident) =>
    sameId(incident.id, latestPersistedRun?.incidentId)
  ) || (sameId(latestRun?.runId, latestPersistedRun?.runId)
    ? latestRun?.incident
    : null);
  const latestRcaCandidate = latestRunIncident?.rca?.dependencyAware?.ranking
    ?.slice()
    .sort((first, second) => Number(first.rank) - Number(second.rank))[0];
  const navigateToIncident = (view) => {
    if (activeSummaryIncident?.id != null) {
      setSelectedIncidentId(String(activeSummaryIncident.id));
    }
    setActiveView(view);
  };
  const nextStepLabel = {
    experiment: 'View telemetry →',
    telemetry: 'Review incident →',
    incidents: 'Compare RCA →',
    rca: 'Remediate →',
    remediation: 'Review incident →'
  }[activeView];
  const goToNextStep = () => {
    if (activeSummaryRun?.runId) {
      selectRun(activeSummaryRun.runId);
    }
    if (activeSummaryIncident?.id != null) {
      setSelectedIncidentId(String(activeSummaryIncident.id));
    }
    if (activeView === 'incidents') {
      setRcaTab('single');
    }
    setActiveView({
      experiment: 'telemetry',
      telemetry: 'incidents',
      incidents: 'rca',
      rca: 'remediation',
      remediation: 'incidents'
    }[activeView]);
  };
  const rcaVariantRankings = [
    ['Severity Only', selectedIncident?.rca?.baseline, false],
    ['Timing', selectedIncident?.rca?.timingAware, false],
    ['Dependency-Aware', selectedIncident?.rca?.dependencyAware, true],
    ['Full-RCA', selectedIncident?.rca?.fullRca, true]
  ].map(([label, result, isRecommended]) => ({
    label,
    isRecommended,
    candidate: result?.ranking?.slice()
      .sort((first, second) => Number(first.rank) - Number(second.rank))[0]
  }));

  return (
    <div className={`dashboard-shell view-${activeView}`}>
      <header className="topbar">
        <a
          className="brand"
          href="#dashboard"
          aria-label="Dependency-Aware RCA"
          onClick={(event) => {
            event.preventDefault();
            setActiveView('overview');
          }}
        >
          <span className="brand-mark" aria-hidden="true">A</span>
          <span>
            <span
              className="brand-name"
              title="Dependency-Aware RCA"
            >
              Dependency-Aware RCA
            </span>
          </span>
        </a>
        <span className={`topbar-status${serviceHealth?.database === 'connected' ? ' is-connected' : serviceHealthError ? ' is-error' : ''}`}>
          <span className={`live-dot${loadingInitial ? ' is-loading' : ''}`} />
          {serviceHealth?.database === 'connected'
            ? 'Database Connected'
            : serviceHealthError
              ? 'Database unavailable'
              : 'Connecting to database'}
        </span>
        <nav className="primary-navigation" aria-label="Dashboard views">
          {DASHBOARD_VIEWS.map((view) => (
            <button
              className="navigation-button"
              type="button"
              key={view.id}
              aria-current={activeView === view.id ? 'page' : undefined}
              onClick={() => setActiveView(view.id)}
            >
              {view.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="dashboard-content" id="dashboard">
        {activeView !== 'overview' && (
          <header
            className={`page-hero-banner${['experiment', 'telemetry', 'incidents', 'rca', 'remediation'].includes(activeView) ? ' has-page-summary' : ''}`}
            aria-labelledby="page-hero-title"
          >
            <div className="page-hero-copy">
              <p className="page-hero-eyebrow">
                <span className="page-hero-dot" aria-hidden="true" />
                {activeViewDetails?.heroEyebrow}
              </p>
              <h1 id="page-hero-title">
                {activeViewDetails?.titlePrefix}
                <span>{activeViewDetails?.titleHighlight}</span>
              </h1>
              <p>{activeViewDetails?.description}</p>
            </div>

            {['experiment', 'telemetry', 'incidents', 'rca', 'remediation'].includes(activeView) && (
              <section className="page-hero-summary" aria-label="What happened summary">
                <div className="page-hero-summary-title">
                  <span className="page-hero-summary-label">WHAT HAPPENED</span>
                  <strong>{activeSummaryScenario?.name ||
                    activeSummaryRun?.scenarioName ||
                    activeSummaryRun?.scenario ||
                    'No run selected'}</strong>
                </div>
                <div className="page-hero-summary-fact">
                  <span>Detector</span>
                  <strong>{formatDetectorName(activeSummaryRun?.detector || activeSummaryRun?.selectedDetector)}</strong>
                </div>
                <div className="page-hero-summary-fact">
                  <span>Root cause hypothesis</span>
                  <strong>{formatServiceName(activeSummaryRootCause)}</strong>
                </div>
                <div className="page-hero-summary-fact">
                  <span>Incident status</span>
                  <strong className={`status-tag status-${String(activeSummaryIncident?.status || 'unknown').toLowerCase()}`}>
                    {activeSummaryIncident?.status || 'Not available'}
                  </strong>
                </div>
                <button type="button" className="page-hero-next-step" onClick={goToNextStep}>
                  {nextStepLabel}
                </button>
              </section>
            )}
          </header>
        )}

        {activeView === 'rca' && (
          <nav className="rca-view-tabs" aria-label="RCA view sections">
            <button
              type="button"
              className={rcaTab === 'single' ? 'is-selected' : ''}
              aria-pressed={rcaTab === 'single'}
              onClick={() => setRcaTab('single')}
            >
              Selected Single Run RCA
            </button>
            <button
              type="button"
              className={rcaTab === 'batch' ? 'is-selected' : ''}
              aria-pressed={rcaTab === 'batch'}
              onClick={() => setRcaTab('batch')}
            >
              Batch Evaluation
            </button>
          </nav>
        )}

        {activeView === 'rca' && rcaTab === 'single' && selectedIncident && (
          <section className="rca-verdict-panel" aria-label="Single run RCA comparison">
            <div className="rca-verdict-banner">
              {orderedRanking.length > 0
                ? `Dependency-Aware RCA ranked ${formatServiceName(orderedRanking[0].service)} #${orderedRanking[0].rank}. This is a hypothesis, not a confirmed cause.`
                : 'A single-run RCA hypothesis is not available for this incident yet.'}
            </div>
            <div className="rca-variant-grid">
              {rcaVariantRankings.map((variant) => (
                <article
                  className={`rca-variant-card${variant.isRecommended ? ' is-recommended' : ''}`}
                  key={variant.label}
                >
                  <span>{variant.label}</span>
                  <strong>{variant.candidate
                    ? formatServiceName(variant.candidate.service)
                    : 'Not available'}</strong>
                  <small>{variant.candidate
                    ? `Rank #${variant.candidate.rank}`
                    : 'No ranking returned'}</small>
                </article>
              ))}
            </div>
          </section>
        )}

        {activeView === 'overview' && (
          <section className="overview-page" aria-label="Operational overview">
            <section className="overview-hero" aria-labelledby="overview-hero-title">
              <div className="overview-hero-copy">
                <p className="overview-hero-eyebrow">
                  <span className="overview-hero-pulse" aria-hidden="true" />
                  DEPENDENCY-AWARE RCA ENGINE
                </p>
                <h1 id="overview-hero-title">
                  Dependency-Aware <span>Root Cause</span> Analysis
                </h1>
                <p className="overview-hero-description">
                  Trace service signals to evidence-backed hypotheses and safe remediation.
                </p>
                <div className="overview-hero-actions">
                  <button
                    type="button"
                    className="hero-cta hero-cta-primary"
                    onClick={() => setActiveView('experiment')}
                  >
                    Run Experiment <span aria-hidden="true">→</span>
                  </button>
                  <button
                    type="button"
                    className="hero-cta hero-cta-secondary"
                    onClick={() => setActiveView('incidents')}
                  >
                    Inspect Incidents <span aria-hidden="true">→</span>
                  </button>
                </div>
              </div>

              <div className="overview-kpi-grid" aria-label="Operations overview">
                <article className="overview-kpi-card">
                  <div className="overview-kpi-top">
                    <span className="overview-kpi-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24"><path d="M5 5h14v14H5z" /><path d="M8 9h8M8 13h5" /></svg>
                    </span>
                    <span className="overview-kpi-index">01</span>
                  </div>
                  <span className="overview-kpi-label">Total Incidents</span>
                  <strong className="overview-kpi-value">{incidentSummary.total}</strong>
                  <span className="overview-kpi-detail">
                    <span>{incidentSummary.open} Open</span>
                    <span>{incidentSummary.resolved} Resolved</span>
                  </span>
                </article>

                <article className="overview-kpi-card">
                  <div className="overview-kpi-top">
                    <span className="overview-kpi-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24"><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></svg>
                    </span>
                    <span className="overview-kpi-index">02</span>
                  </div>
                  <span className="overview-kpi-label">Scenarios Available</span>
                  <strong className="overview-kpi-value">{scenarios.length}</strong>
                  <span className="overview-kpi-detail">{topology.components.length} nodes</span>
                </article>

                <article className="overview-kpi-card">
                  <div className="overview-kpi-top">
                    <span className="overview-kpi-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24"><circle cx="6" cy="17" r="2" /><circle cx="18" cy="7" r="2" /><path d="M8 16c4-1 5-7 8-8" /><path d="M13 8h3v3" /></svg>
                    </span>
                    <span className="overview-kpi-index">03</span>
                  </div>
                  <span className="overview-kpi-label">Top RCA Hypothesis</span>
                  <strong className="overview-kpi-value overview-kpi-value-text">
                    {latestRcaCandidate ? formatServiceName(latestRcaCandidate.service) : 'Not available'}
                  </strong>
                  <span className="overview-kpi-detail">Latest run · hypothesis, not confirmed</span>
                </article>

                <article className="overview-kpi-card">
                  <div className="overview-kpi-top">
                    <span className="overview-kpi-icon" aria-hidden="true">
                      <svg viewBox="0 0 24 24"><path d="M3 12h4l2-6 4 12 2-6h6" /></svg>
                    </span>
                    <span className="overview-kpi-index">04</span>
                  </div>
                  <span className="overview-kpi-label">Latest Detector / Status</span>
                  <strong className="overview-kpi-value overview-kpi-value-text">
                    {formatDetectorName(latestPersistedRun?.detector)}
                  </strong>
                  <span className="overview-kpi-detail">
                    {latestPersistedRun?.status || 'No run recorded'}
                  </span>
                </article>
              </div>
            </section>

            <section className="overview-lower" aria-label="Latest run and workflow">
              <article className="overview-latest-card">
                <div className="overview-latest-main">
                  <p className="eyebrow">LATEST SCENARIO RUN</p>
                  {latestPersistedRun ? (
                    <>
                      <h2>
                        {getScenarioForRun(latestPersistedRun, scenarios)?.name ||
                          latestPersistedRun.scenarioName ||
                          latestPersistedRun.scenario ||
                          latestPersistedRun.scenarioId}
                      </h2>
                      <div className="overview-latest-meta">
                        <code className="id-tag" title={latestPersistedRun.runId}>
                          Run {formatShortId(latestPersistedRun.runId)}
                        </code>
                        <span>·</span>
                        <span>{formatDetectorName(latestPersistedRun.detector)}</span>
                        <span>·</span>
                        <span>{latestPersistedRun.status || 'Status unavailable'}</span>
                        <span>·</span>
                        <time dateTime={latestPersistedRun.startedAt}>
                          {formatTimestamp(latestPersistedRun.startedAt)}
                        </time>
                      </div>
                    </>
                  ) : (
                    <p className="empty-inline">No scenario runs have been recorded.</p>
                  )}
                  {serviceHealthError && (
                    <p className="overview-health-error" role="alert">
                      Database health unavailable: {serviceHealthError}
                    </p>
                  )}
                </div>
                <div className="overview-latest-actions">
                  {latestPersistedRun?.runId && (
                    <button
                      type="button"
                      className="table-action-button"
                      onClick={() => {
                        selectRun(latestPersistedRun.runId);
                        setActiveView('telemetry');
                      }}
                    >
                      View telemetry
                    </button>
                  )}
                  {latestPersistedRun?.incidentId != null && (
                    <button
                      type="button"
                      className="hero-cta hero-cta-secondary"
                      onClick={() => navigateToIncident('incidents')}
                    >
                      Inspect incident <span aria-hidden="true">→</span>
                    </button>
                  )}
                </div>
              </article>

              <nav className="overview-workflow-strip" aria-label="Investigation workflow">
                <span className="overview-workflow-label">Continue workflow</span>
                <button type="button" onClick={() => setActiveView('experiment')}>
                  <span>01</span><span>Run Experiment</span><b aria-hidden="true">→</b>
                </button>
                <button type="button" onClick={() => setActiveView('telemetry')}>
                  <span>02</span><span>Telemetry</span><b aria-hidden="true">→</b>
                </button>
                <button type="button" onClick={() => setActiveView('incidents')}>
                  <span>03</span><span>Incidents</span><b aria-hidden="true">→</b>
                </button>
                <button type="button" onClick={() => {
                  setRcaTab('single');
                  setActiveView('rca');
                }}>
                  <span>04</span><span>Compare RCA</span><b aria-hidden="true">→</b>
                </button>
                <button type="button" onClick={() => setActiveView('remediation')}>
                  <span>05</span><span>Remediation</span><b aria-hidden="true">→</b>
                </button>
              </nav>
            </section>
          </section>
        )}

        <section className="run-panel" hidden={activeView !== 'experiment'} aria-labelledby="run-heading">
          <div className="run-heading">
            <div>
              <p className="eyebrow">SCENARIO CONTROL</p>
              <h2 id="run-heading">Run a fault scenario</h2>
              <p>Generate a controlled run, then follow its correlated incident evidence and RCA hypothesis.</p>
            </div>
          </div>

          <form className="control-row" onSubmit={runScenario}>
            <label className="field-label">
              <span>Scenario</span>
              <select
                value={selectedScenario}
                disabled={loadingInitial || runningScenario || scenarios.length === 0}
                onChange={(event) => selectScenario(event.target.value)}
              >
                {scenarios.map((scenario) => (
                  <option key={scenario.id} value={scenario.id}>{scenario.name}</option>
                ))}
              </select>
            </label>

            <label className="field-label">
              <span>Anomaly detector</span>
              <select
                value={selectedDetector}
                disabled={loadingInitial || runningScenario}
                onChange={(event) => setSelectedDetector(event.target.value)}
              >
                <option value="threshold">Threshold</option>
                <option value="z-score">Z-score</option>
                <option value="isolation-forest">Isolation Forest</option>
              </select>
            </label>

            <label className="field-label seed-field">
              <span>Seed</span>
              <input
                type="number"
                min="0"
                step="1"
                value={seed}
                disabled={loadingInitial || runningScenario}
                onChange={(event) => setSeed(event.target.value)}
              />
            </label>

            <button
              className="run-button"
              type="submit"
              disabled={loadingInitial || runningScenario || !selectedScenario || !Number.isFinite(Number(seed))}
            >
              {runningScenario ? 'Running…' : 'Run Scenario →'}
            </button>
          </form>

          {selectedScenarioData && (
            <p className="scenario-meta">
              {selectedScenarioData.faultType} <span aria-hidden="true">·</span> {selectedScenarioData.durationSeconds}s simulation
            </p>
          )}
          {scenarios.length === 0 && !loadingInitial && !requestErrors.scenarios && (
            <p className="empty-inline">No scenarios are available.</p>
          )}
          {renderRequestError('scenarios', 'Scenario list')}
          {renderRequestError('topology', 'Topology')}
          {renderRequestError('run', 'Scenario run')}
          <p className="live-announcement" aria-live="polite" aria-atomic="true">{announcement}</p>
          <section className="latest-run-summary" aria-label="Latest scenario result">
            <div>
              <p className="eyebrow">LATEST RUN RESULT</p>
              {latestPersistedRun ? (
                <>
                  <strong>{latestPersistedRun.scenarioName || latestPersistedRun.scenario || latestPersistedRun.scenarioId}</strong>
                  <span>{formatDetectorName(latestPersistedRun.detector)} · {latestPersistedRun.status || 'Status not reported'}</span>
                  <code className="id-tag" title={latestPersistedRun.runId}>
                    Run {formatShortId(latestPersistedRun.runId)}
                  </code>
                </>
              ) : (
                <p className="empty-inline">No scenario result is available yet.</p>
              )}
            </div>
            <div className="latest-run-actions">
              {latestPersistedRun?.incidentId != null && (
                <button
                  type="button"
                  className="remediation-secondary-button"
                  onClick={() => {
                    setSelectedIncidentId(String(latestPersistedRun.incidentId));
                    setActiveView('incidents');
                  }}
                >
                  View created incident
                </button>
              )}
              {latestPersistedRun && (
                <button
                  type="button"
                  className="remediation-secondary-button"
                  onClick={() => {
                    selectRun(latestPersistedRun.runId);
                    setActiveView('telemetry');
                  }}
                >
                  View run telemetry
                </button>
              )}
            </div>
          </section>
        </section>

        {!loadingInitial && (
        <section
          className="evaluation-runs-panel"
          hidden={activeView !== 'rca'}
          aria-labelledby="evaluation-runs-heading"
        >
            <div className="panel-title-row">
              <div>
                <p className="eyebrow">{rcaTab === 'batch' ? 'BATCH EVALUATION' : 'SELECTED RUN'}</p>
                <h2 id="evaluation-runs-heading">
                  {rcaTab === 'single' ? 'Selected run controls' : 'Batch evaluation controls'}
                </h2>
              </div>
              <span
                className="count-label"
                hidden={rcaTab === 'single'}
              >
                {evaluationBatches.length}
              </span>
            </div>

            <div className="rca-target-controls" hidden={activeView !== 'rca' || rcaTab !== 'single'}>
              <label className="field-label">
                Selected incident
                <select
                  value={selectedIncidentId || ''}
                  onChange={(event) => setSelectedIncidentId(event.target.value || null)}
                  disabled={incidents.length === 0}
                >
                  <option value="">Select an incident</option>
                  {incidents.map((incident) => (
                    <option key={incident.id} value={incident.id}>
                      {incident.title || `Incident ${incident.id}`}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                Selected run
                <select
                  value={selectedRunId || ''}
                  onChange={(event) => selectRun(event.target.value)}
                  disabled={runs.length === 0}
                >
                  <option value="">Select a run</option>
                  {runs.map((run) => (
                    <option key={run.runId} value={run.runId}>
                      {getScenarioForRun(run, scenarios)?.name || run.scenarioName || run.scenario?.name || run.scenario || run.scenarioId} · {formatShortId(run.runId)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <form
              className="evaluation-run-form"
              hidden={activeView !== 'rca' || rcaTab !== 'batch'}
              onSubmit={startEvaluation}
            >
              <fieldset className="evaluation-choice-group">
                <legend>Scenarios</legend>
                <div className="evaluation-checkbox-list">
                  {scenarios.map((scenario) => (
                    <label className="evaluation-checkbox" key={scenario.id}>
                      <input
                        type="checkbox"
                        checked={evaluationScenarioIds.includes(scenario.id)}
                        onChange={() => toggleSelection(
                          scenario.id,
                          evaluationScenarioIds,
                          setEvaluationScenarioIds
                        )}
                      />
                      <span>{scenario.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="evaluation-choice-group">
                <legend>Detectors</legend>
                <div className="evaluation-checkbox-list evaluation-checkbox-list-inline">
                  {[
                    ['threshold', 'Threshold'],
                    ['z-score', 'Z-score'],
                    ['isolation-forest', 'Isolation Forest']
                  ].map(([value, label]) => (
                    <label className="evaluation-checkbox" key={value}>
                      <input
                        type="checkbox"
                        checked={evaluationDetectors.includes(value)}
                        onChange={() => toggleSelection(
                          value,
                          evaluationDetectors,
                          setEvaluationDetectors
                        )}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="evaluation-choice-group">
                <legend>RCA variants</legend>
                <div className="evaluation-checkbox-list evaluation-checkbox-list-inline">
                  {[
                    ['severity-only', 'Severity only'],
                    ['severity-plus-timing', 'Severity + timing'],
                    ['severity-timing-dependency', 'Dependency-aware'],
                    ['full-rca', 'Full-RCA']
                  ].map(([value, label]) => (
                    <label className="evaluation-checkbox" key={value}>
                      <input
                        type="checkbox"
                        checked={evaluationRcaMethods.includes(value)}
                        onChange={() => toggleSelection(
                          value,
                          evaluationRcaMethods,
                          setEvaluationRcaMethods
                        )}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <section className="ablation-intro" aria-labelledby="ablation-intro-heading">
                <h3 id="ablation-intro-heading">RCA ablation</h3>
                <p>Compare whether dependency information improves root-cause ranking across the selected scenarios. These are aggregate evaluation metrics, not confirmed incident root causes.</p>
              </section>

              <div className="evaluation-run-controls">
                <label className="field-label">
                  <span>Repetitions</span>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    step="1"
                    value={evaluationRepetitions}
                    onChange={(event) => setEvaluationRepetitions(event.target.value)}
                  />
                </label>
                <label className="field-label">
                  <span>Starting seed</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={evaluationSeedStart}
                    onChange={(event) => setEvaluationSeedStart(event.target.value)}
                  />
                </label>
                <div className="evaluation-start-control">
                  <button
                    className="run-button"
                    type="submit"
                    disabled={submittingEvaluation || evaluationScenarioIds.length === 0 || evaluationDetectors.length === 0}
                  >
                    {submittingEvaluation ? 'Submitting…' : 'Start evaluation'}
                  </button>
                  {evaluationScenarioIds.length === 0 && (
                    <span className="evaluation-scenario-note">Select at least 1 scenario</span>
                  )}
                </div>
              </div>
              {renderRequestError('evaluationSubmit', 'Evaluation request')}
            </form>

            <div hidden={activeView !== 'rca' || rcaTab !== 'batch'}>
            {renderRequestError('evaluations', 'Evaluation history')}
            {renderRequestError('evaluationDetail', 'Evaluation results')}
            {loadingEvaluationDetail && <p className="empty-inline" role="status">Loading evaluation results…</p>}

            {evaluationBatches.length === 0 && !requestErrors.evaluations ? (
              <p className="empty-inline">No evaluation batches have been run.</p>
            ) : (
              <div className="evaluation-batch-list" aria-label="Evaluation batch history">
                {evaluationBatches.map((batch) => (
                  <button
                    className={`evaluation-batch-button${selectedEvaluationId === batch.evaluationId ? ' is-selected' : ''}`}
                    type="button"
                    key={batch.evaluationId}
                    aria-pressed={selectedEvaluationId === batch.evaluationId}
                    onClick={() => setSelectedEvaluationId(batch.evaluationId)}
                  >
                    <span className={`evaluation-status status-${batch.status}`}>{batch.status}</span>
                    <code className="id-tag" title={batch.evaluationId}>
                      {formatShortId(batch.evaluationId)}
                    </code>
                    <span>{batch.completedRuns || 0}/{batch.totalRuns || 0} runs</span>
                    <time dateTime={batch.createdAt}>{formatTimestamp(batch.createdAt)}</time>
                  </button>
                ))}
              </div>
            )}

            {selectedEvaluation && (
              <div className="evaluation-batch-detail">
                <div className="panel-title-row evaluation-batch-heading">
                  <div>
                    <p className="eyebrow">BATCH STATUS</p>
                    <h3>{selectedEvaluation.status}</h3>
                    <p className="subtle-copy">
                      {selectedEvaluation.completedRuns} of {selectedEvaluation.totalRuns} runs completed
                      {selectedEvaluation.error ? ` · ${selectedEvaluation.error}` : ''}
                    </p>
                  </div>
                  {['completed', 'failed'].includes(selectedEvaluation.status) && (
                    <div className="evaluation-exports">
                      <a href={apiUrl(`/api/evaluation/ablation/${selectedEvaluation.evaluationId}/export?format=csv`)} download>
                        Download CSV
                      </a>
                      <a href={apiUrl(`/api/evaluation/ablation/${selectedEvaluation.evaluationId}/export?format=json`)} download>
                        Download JSON
                      </a>
                    </div>
                  )}
                </div>
                <progress
                  className="evaluation-progress"
                  max={Math.max(selectedEvaluation.totalRuns || 1, 1)}
                  value={selectedEvaluation.completedRuns || 0}
                  aria-label="Evaluation batch progress"
                />

                {selectedEvaluation.aggregateMetrics && (
                  <>
                    <div className="batch-summary-grid" aria-label="Batch evaluation highlights">
                      <article>
                        <span>Best detector F1</span>
                        <strong>{bestDetectorMetric
                          ? `${formatDetectorName(bestDetectorMetric.detector)} · ${formatPercent(bestDetectorMetric.f1Score)}`
                          : 'Not available'}</strong>
                      </article>
                      <article>
                        <span>Top RCA variant</span>
                        <strong>{bestRcaMetric
                          ? `${formatMethodName(bestRcaMetric.method)} · ${formatPercent(bestRcaMetric.top1Accuracy)}`
                          : 'Not available'}</strong>
                      </article>
                      <article>
                        <span>Alerts grouped</span>
                        <strong>
                          {selectedEvaluation.aggregateMetrics.alertCorrelation?.rawAlertCount ?? 0}
                          {' → '}
                          {selectedEvaluation.aggregateMetrics.alertCorrelation?.groupedIncidentCount ?? 0}
                        </strong>
                        <small>
                          {formatPercent(selectedEvaluation.aggregateMetrics.alertCorrelation?.alertReductionRatio)} reduction
                        </small>
                      </article>
                    </div>
                    <div className="batch-row-legend" aria-label="Table highlight legend">
                      <span><i className="legend-best-score" /> Best score</span>
                      <span><i className="legend-dependency-variant" /> Dependency-aware variant</span>
                    </div>
                    <div className="evaluation-result-grid">
                      <section>
                        <h3>Detector metrics</h3>
                        {selectedEvaluation.aggregateMetrics.detectorMetrics?.length ? (
                          <div className="table-scroll">
                            <table className="compact-table">
                              <thead><tr><th>Detector</th><th>Runs</th><th>Precision</th><th>Recall</th><th>F1</th><th>False-positive rate</th><th>Delay (s)</th></tr></thead>
                              <tbody>
                                {selectedEvaluation.aggregateMetrics.detectorMetrics.map((metric) => (
                                  <tr
                                    className={metric.detector === bestDetectorMetric?.detector ? 'ablation-best-row' : ''}
                                    key={metric.detector}
                                  >
                                    <td>{formatDetectorName(metric.detector)}</td>
                                    <td>{metric.runCount}</td>
                                    <td>{formatPercent(metric.precision)}</td>
                                    <td>{formatPercent(metric.recall)}</td>
                                    <td>{formatPercent(metric.f1Score)}</td>
                                    <td>{formatPercent(metric.falsePositiveRate)}</td>
                                    <td>{formatFixed3(metric.detectionDelaySeconds)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : <p className="empty-inline">Detector metrics will appear as runs complete.</p>}
                      </section>

                      <section>
                        <h3>RCA ablation comparison</h3>
                        {selectedEvaluation.aggregateMetrics.rcaMetrics?.length ? (
                          <div className="table-scroll">
                            <table className="compact-table">
                              <thead><tr><th>Detector</th><th>Method</th><th>Runs</th><th>Top 1</th><th>Top 3</th><th>MRR</th><th>Diagnosis (ms)</th></tr></thead>
                              <tbody>
                                {selectedEvaluation.aggregateMetrics.rcaMetrics.map((metric) => (
                                  <tr
                                    className={[
                                      metric === bestRcaMetric ? 'ablation-best-row' : '',
                                      metric.method === 'full-rca' ? 'ablation-full-row' : '',
                                      metric.method === 'severity-timing-dependency'
                                        ? 'ablation-dependency-row'
                                        : ''
                                    ].filter(Boolean).join(' ')}
                                    key={`${metric.detector}-${metric.method}`}
                                  >
                                    <td>{formatDetectorName(metric.detector)}</td>
                                    <td>{formatMethodName(metric.method)}</td>
                                    <td>{metric.runCount}</td>
                                    <td>{formatPercent(metric.top1Accuracy)}</td>
                                    <td>{formatPercent(metric.top3Accuracy)}</td>
                                    <td>{formatPercent(metric.meanReciprocalRank)}</td>
                                    <td>{formatFixed3(metric.diagnosisLatencyMs)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : <p className="empty-inline">RCA metrics will appear as runs complete.</p>}
                      </section>
                    </div>

                    <section className="evaluation-breakdown">
                      <h3>Scenario and detector breakdown</h3>
                      {selectedEvaluation.aggregateMetrics.scenarioDetectorBreakdown?.length ? (
                        <div className="table-scroll evaluation-breakdown-scroll">
                          <table className="compact-table">
                            <thead><tr><th>Scenario</th><th>Detector</th><th>Runs</th><th>Precision</th><th>Recall</th><th>F1</th><th>Dependency-aware Top 1</th><th>Dependency-aware MRR</th></tr></thead>
                            <tbody>
                              {selectedEvaluation.aggregateMetrics.scenarioDetectorBreakdown.map((row) => {
                                const dependencyMetrics = row.rcaMetrics?.find(
                                  (metric) => metric.method === 'severity-timing-dependency'
                                );
                                return (
                                  <tr key={`${row.scenarioId}-${row.detector}`}>
                                    <td>{row.scenarioId}</td><td>{formatDetectorName(row.detector)}</td><td>{row.detectorMetrics.runCount}</td>
                                    <td>{formatPercent(row.detectorMetrics.precision)}</td><td>{formatPercent(row.detectorMetrics.recall)}</td>
                                    <td>{formatPercent(row.detectorMetrics.f1Score)}</td>
                                    <td>{formatPercent(dependencyMetrics?.top1Accuracy)}</td>
                                    <td>{formatPercent(dependencyMetrics?.meanReciprocalRank)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : <p className="empty-inline">Scenario breakdown will appear as runs complete.</p>}
                    </section>

                    <div className="evaluation-alert-metrics">
                      <span>Raw alerts <strong>{selectedEvaluation.aggregateMetrics.alertCorrelation?.rawAlertCount ?? 0}</strong></span>
                      <span>Grouped incidents <strong>{selectedEvaluation.aggregateMetrics.alertCorrelation?.groupedIncidentCount ?? 0}</strong></span>
                      <span>Alert reduction <strong>{formatPercent(selectedEvaluation.aggregateMetrics.alertCorrelation?.alertReductionRatio)}</strong></span>
                    </div>
                  </>
                )}
              </div>
            )}
            </div>
          </section>
        )}

        {!loadingInitial && (
          <details className="correlation-settings-panel" hidden={activeView !== 'experiment'}>
            <summary id="correlation-settings-heading" className="advanced-settings-summary">
              <span>
                <span className="eyebrow">ADVANCED</span>
                <strong>Advanced correlation settings</strong>
              </span>
              <small>
                {correlationSettings.incidentWindowSeconds}s incident ·
                {' '}{correlationSettings.deduplicationWindowSeconds}s deduplication ·
                {' '}{correlationSettings.maxAlertsPerIncident} alerts ·
                {' '}{correlationSettings.dependencyPathsInfluenceGrouping ? 'dependency grouping enabled' : 'dependency grouping disabled'}
              </small>
            </summary>
            {renderRequestError('correlationSettings', 'Correlation settings')}
            {requestErrors.correlationSettings ? (
              <p className="empty-inline">Correlation settings are unavailable.</p>
            ) : (
              <form className="correlation-settings-form" onSubmit={saveCorrelationSettings}>
                <label className="field-label">
                  <span>Incident window (seconds)</span>
                  <input
                    type="number"
                    min="0"
                    max="86400"
                    step="1"
                    value={correlationSettings.incidentWindowSeconds}
                    onChange={(event) => setCorrelationSettings((current) => ({
                      ...current,
                      incidentWindowSeconds: Number(event.target.value)
                    }))}
                  />
                </label>
                <label className="field-label">
                  <span>Deduplication window (seconds)</span>
                  <input
                    type="number"
                    min="0"
                    max="86400"
                    step="1"
                    value={correlationSettings.deduplicationWindowSeconds}
                    onChange={(event) => setCorrelationSettings((current) => ({
                      ...current,
                      deduplicationWindowSeconds: Number(event.target.value)
                    }))}
                  />
                </label>
                <label className="field-label">
                  <span>Maximum grouped alerts per incident</span>
                  <input
                    type="number"
                    min="1"
                    max="10000"
                    step="1"
                    value={correlationSettings.maxAlertsPerIncident}
                    onChange={(event) => setCorrelationSettings((current) => ({
                      ...current,
                      maxAlertsPerIncident: Number(event.target.value)
                    }))}
                  />
                </label>
                <label className="correlation-dependency-toggle">
                  <input
                    type="checkbox"
                    checked={correlationSettings.dependencyPathsInfluenceGrouping}
                    onChange={(event) => setCorrelationSettings((current) => ({
                      ...current,
                      dependencyPathsInfluenceGrouping: event.target.checked
                    }))}
                  />
                  <span>Use shared dependency paths when grouping related services</span>
                </label>
                {renderRequestError('correlationSettingsSave', 'Save settings')}
                <button className="run-button correlation-settings-save" type="submit" disabled={savingCorrelationSettings}>
                  {savingCorrelationSettings ? 'Saving…' : 'Save correlation settings'}
                </button>
              </form>
            )}
          </details>
        )}

        {!loadingInitial && (
          <details className="correlation-settings-panel run-history-details" hidden={activeView !== 'experiment'}>
            <summary className="advanced-settings-summary" id="run-history-heading">
              <span>
                <strong>Run history · {runs.length} runs</strong>
              </span>
            </summary>
            {renderRequestError('runs', 'Run history')}
            {renderRequestError('runDetail', 'Selected run')}
            {loadingRunDetail && <p className="empty-inline" role="status">Loading selected run telemetry and incident…</p>}
            <div className="run-history-segmented" role="group" aria-label="Run history range">
              <button
                className={!showAllRuns ? 'is-selected' : ''}
                type="button"
                aria-pressed={!showAllRuns}
                onClick={() => setShowAllRuns(false)}
              >
                Latest 15
              </button>
              <button
                className={showAllRuns ? 'is-selected' : ''}
                type="button"
                aria-pressed={showAllRuns}
                onClick={() => setShowAllRuns(true)}
              >
                All runs
              </button>
            </div>
            {!requestErrors.runs && runs.length === 0 ? (
              <p className="empty-inline">No scenario runs have been recorded.</p>
            ) : !requestErrors.runs && (
              <>
                <div className="table-scroll run-history-table-scroll">
                  <table className="compact-table run-history-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Scenario</th>
                        <th>Detector</th>
                        <th>Seed</th>
                        <th>Status</th>
                        <th><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {runs.slice(0, showAllRuns ? runs.length : 15).map((run) => (
                        <tr key={run.runId} className={sameId(selectedRunId, run.runId) ? 'is-selected' : ''}>
                          <td><time dateTime={run.startedAt}>{formatTimestampWithSeconds(run.startedAt)}</time></td>
                          <td>{getScenarioForRun(run, scenarios)?.name || run.scenarioName || run.scenario?.name || run.scenario || run.scenarioId}</td>
                          <td><span className="detector-chip">{formatDetectorName(run.detector)}</span></td>
                          <td>{run.seed ?? '—'}</td>
                          <td>
                            <span className={`status-tag status-${String(run.status || 'unknown').toLowerCase()}`}>
                              {run.status || 'Unknown'}
                            </span>
                          </td>
                          <td>
                            <button
                              className="table-action-button"
                              type="button"
                              onClick={() => selectRun(run.runId)}
                            >
                              View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </details>
        )}

        {loadingInitial && (
          <section className="loading-state" role="status">
            <span className="loading-mark" aria-hidden="true" />
            <p>Loading telemetry, alerts, incidents, scenarios, and topology…</p>
          </section>
        )}

        {!loadingInitial && (
          <>
            <details className="signal-activity-details" hidden={activeView !== 'incidents'}>
              <summary>Recent telemetry and alert activity</summary>
            <section className="overview-grid" aria-label="Recent system signals">
              <article className="data-panel">
                <div className="panel-title-row">
                  <div><p className="eyebrow">PERSISTED DATA</p><h2>Recent telemetry</h2></div>
                  <span className="count-label">{telemetry.length}</span>
                </div>
                {renderRequestError('telemetry', 'Telemetry')}
                {!requestErrors.telemetry && sortedTelemetry.length === 0 ? (
                  <p className="empty-inline">No persisted telemetry is available.</p>
                ) : !requestErrors.telemetry && (
                  <ul className="activity-list">
                    {sortedTelemetry.slice(0, 6).map((item, index) => (
                      <li className="activity-row" key={item.id ?? `${item.service}-${index}`}>
                        <span className="activity-service">{formatServiceName(item.service)}</span>
                        <span className="activity-value">{item.metricName ?? item.metric_name ?? item.type ?? 'Telemetry'}: {item.metricValue ?? item.metric_value ?? '—'}</span>
                        <time dateTime={item.timestamp}>{formatTimestamp(item.timestamp)}</time>
                      </li>
                    ))}
                  </ul>
                )}
              </article>

              <article className="data-panel">
                <div className="panel-title-row">
                  <div><p className="eyebrow">CORRELATED SIGNALS</p><h2>Detected alerts</h2></div>
                  <span className="count-label">{alerts.length}</span>
                </div>
                {renderRequestError('alerts', 'Alerts')}
                {!requestErrors.alerts && sortedAlerts.length === 0 ? (
                  <p className="empty-inline">No alerts have been recorded.</p>
                ) : !requestErrors.alerts && (
                  <ul className="activity-list">
                    {sortedAlerts.slice(0, 6).map((alert, index) => (
                      <li className="activity-row alert-row" key={alert.id ?? `${alert.service}-${index}`}>
                        <span className="activity-service">{formatServiceName(alert.service)}</span>
                        <span className="activity-value">{alert.alertType ?? alert.metricName ?? 'Alert'} · {alert.metricValue ?? '—'}</span>
                        <span className={`severity-tag ${severityClass(alert.severity)}`}>{alert.severity || 'Unknown'}</span>
                        <time dateTime={alert.lastSeen || alert.timestamp}>{formatTimestamp(alert.lastSeen || alert.timestamp)}</time>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            </section>
            </details>

            {(activeView === 'telemetry' || (activeView === 'rca' && rcaTab === 'batch')) && (
            <section className="visual-analytics-panel" aria-labelledby="visual-analytics-heading">
              <div className="panel-title-row" hidden={activeView !== 'telemetry'}>
                <div>
                  <p className="eyebrow">SELECTED RUN TELEMETRY</p>
                  <h2 id="visual-analytics-heading">Telemetry trend</h2>
                  <p className="subtle-copy">
                    Explore telemetry samples and detector markers for the selected run.
                  </p>
                </div>
              </div>

              <Suspense fallback={<p className="empty-inline" role="status">Loading chart visualizations…</p>}>
              {activeView === 'telemetry' && (
              <section className="chart-card telemetry-chart-card" aria-labelledby="telemetry-chart-heading">
                <div className="chart-card-heading">
                  <div>
                    <h3 id="telemetry-chart-heading">Telemetry trend</h3>
                    <p>Metric samples from the selected persisted run; highlighted points were flagged by an available detector.</p>
                  </div>
                  <div className="chart-controls">
                    <label className="field-label">
                      Run
                      <select
                        value={selectedRunId || ''}
                        onChange={(event) => selectRun(event.target.value)}
                        disabled={runs.length === 0}
                      >
                        <option value="">Select a run</option>
                        {runs.map((run) => (
                          <option key={run.runId} value={run.runId}>
                            {getScenarioForRun(run, scenarios)?.name || run.scenarioName || run.scenario?.name || run.scenario || run.scenarioId} · {formatTimestamp(run.startedAt)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field-label">
                      Service
                      <select
                        value={selectedTrendService}
                        onChange={(event) => setSelectedTrendService(event.target.value)}
                        disabled={trendServices.length === 0}
                      >
                        <option value="">Select a service</option>
                        {trendServices.map((service) => (
                          <option key={service} value={service}>{formatServiceName(service)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field-label">
                      Metric
                      <select
                        value={selectedTrendMetric}
                        onChange={(event) => setSelectedTrendMetric(event.target.value)}
                        disabled={trendMetrics.length === 0}
                      >
                        <option value="">Select a metric</option>
                        {trendMetrics.map((metric) => (
                          <option key={metric} value={metric}>{metric}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                {loadingRunDetail && <p className="empty-inline" role="status">Loading selected run telemetry for the chart…</p>}
                {renderRequestError('runDetail', 'Telemetry trend')}
                {!loadingRunDetail && !requestErrors.runDetail && !selectedRunId && (
                  <p className="empty-inline">Select a scenario run to chart its telemetry.</p>
                )}
                {!loadingRunDetail && !requestErrors.runDetail && selectedRunId && latestRun &&
                  (predictionChoices.length === 0 ? (
                    <p className="empty-inline">No service/metric samples are available for this run.</p>
                  ) : trendMetricSampleCount === 0 ? (
                    <p className="empty-inline">No samples match the selected service and metric.</p>
                  ) : trendChartData.length === 0 ? (
                    <p className="empty-inline">Matching telemetry samples have no valid timestamps or numeric metric values.</p>
                  ) : (
                    <>
                      <div
                        className="chart-plot"
                        role="img"
                        aria-label={`Time-series chart for ${formatServiceName(selectedTrendService)} ${selectedTrendMetric}; ${trendChartData.length} valid samples, ${trendChartData.filter((point) => point.anomalyValue != null).length} flagged points.`}
                      >
                        <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={280}>
                          <ComposedChart data={trendChartData} margin={{ top: 12, right: 18, left: 4, bottom: 28 }}>
                            <CartesianGrid stroke={CHART_GRID_COLOR} strokeDasharray="3 3" />
                            <XAxis
                              dataKey="timestamp"
                              type="number"
                              domain={['dataMin', 'dataMax']}
                              tickFormatter={formatChartTime}
                              tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }}
                              minTickGap={28}
                            />
                            <YAxis
                              dataKey="value"
                              type="number"
                              domain={['auto', 'auto']}
                              tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }}
                              width={52}
                              label={{ value: selectedTrendMetric, angle: -90, position: 'insideLeft', fill: CHART_TICK_COLOR, fontSize: 10 }}
                            />
                            <Tooltip
                              content={<TelemetryTooltip
                                service={selectedTrendService}
                                metric={selectedTrendMetric}
                              />}
                              contentStyle={CHART_TOOLTIP_STYLE}
                            />
                            <Legend
                              verticalAlign="bottom"
                              height={28}
                              iconType="circle"
                              formatter={(value) => value === 'value' ? 'Metric value' : 'Flagged anomaly'}
                              wrapperStyle={{ paddingTop: 10, color: CHART_TICK_COLOR }}
                            />
                            <Line
                              type="monotone"
                              dataKey="value"
                              name="value"
                              stroke="#22D3EE"
                              strokeWidth={2}
                              dot={(props) => props.payload?.anomalyValue != null
                                ? null
                                : <circle
                                    cx={props.cx}
                                    cy={props.cy}
                                    r={2.5}
                                    fill="#94A3B8"
                                    stroke="#0B1A30"
                                    strokeWidth={1}
                                  />}
                              activeDot={{ r: 4 }}
                              connectNulls={false}
                            />
                            <Scatter
                              dataKey="anomalyValue"
                              name="anomalyValue"
                              fill="#F87171"
                              legendType="circle"
                              shape={(props) => props.payload?.anomalyValue == null
                                ? null
                                : <circle
                                    cx={props.cx}
                                    cy={props.cy}
                                    r={5}
                                    fill="#F87171"
                                    stroke="#0B1A30"
                                    strokeWidth={1.5}
                                  />}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                      {trendMissingSampleCount > 0 && (
                        <p className="chart-note">{trendMissingSampleCount} matching sample{trendMissingSampleCount === 1 ? ' was' : 's were'} omitted because the timestamp or metric value was invalid.</p>
                      )}
                      <div className="chart-data-scroll">
                        <table className="chart-data-table">
                          <caption>Telemetry trend data for {formatServiceName(selectedTrendService)} · {selectedTrendMetric}</caption>
                          <thead><tr><th>Timestamp</th><th>Value</th><th>Detector flag</th></tr></thead>
                          <tbody>
                            {trendChartData.map((point) => (
                              <tr key={point.id ?? point.timestamp}>
                                <td>{formatTimestampWithSeconds(point.timestamp)}</td>
                                <td>{point.value}</td>
                                <td>{point.detectorStatus}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ))}
              </section>
              )}

              {activeView === 'rca' && rcaTab === 'batch' && (
              <section
                className="evaluation-charts"
                aria-label="Evaluation charts"
              >
                <header className="evaluation-charts-heading">
                  <p className="eyebrow">AGGREGATE EXPERIMENT RESULTS</p>
                  <h2>Detector and RCA comparisons</h2>
                  <p>Detector anomaly results and RCA hypothesis results are reported separately.</p>
                </header>
                {loadingEvaluationDetail && (
                  <p className="empty-inline" role="status">Loading evaluation aggregates…</p>
                )}
                {renderRequestError('evaluationDetail', 'Evaluation charts')}
                {!loadingEvaluationDetail && !requestErrors.evaluationDetail && !selectedEvaluation && (
                  <p className="empty-inline">
                    {evaluationBatches.length === 0
                      ? 'Run an evaluation batch to compare detector, RCA, and alert-correlation results.'
                      : 'Select an evaluation run to display its aggregate charts.'}
                  </p>
                )}
                {!loadingEvaluationDetail && !requestErrors.evaluationDetail && selectedEvaluation && (
                  <>
                    {selectedEvaluation.aggregateMetrics ? (
                      <>
                        <article className="chart-card" aria-labelledby="detector-chart-heading">
                          <div className="chart-card-heading">
                            <div>
                              <h3 id="detector-chart-heading">Detector comparison</h3>
                              <p>Aggregate precision, recall, and F1 by detector across the selected evaluation batch.</p>
                            </div>
                          </div>
                          {hasDetectorChartData ? (
                            <>
                              <div
                                className="chart-plot"
                                role="img"
                                aria-label={`Detector evaluation chart for ${detectorChartData.length} detectors, comparing precision, recall, and F1.`}
                              >
                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
                                  <LineChart data={detectorChartData} margin={{ top: 12, right: 18, left: 4, bottom: 8 }}>
                                    <CartesianGrid stroke={CHART_GRID_COLOR} strokeDasharray="3 3" />
                                    <XAxis dataKey="detector" tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }} />
                                    <YAxis domain={[0, 1]} tickFormatter={formatPercent} tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }} width={52} />
                                    <Tooltip formatter={(value) => formatPercent(value)} contentStyle={CHART_TOOLTIP_STYLE} />
                                    <Legend wrapperStyle={{ color: CHART_TICK_COLOR }} />
                                    <Line type="monotone" dataKey="Precision" stroke="#22D3EE" strokeWidth={2} />
                                    <Line type="monotone" dataKey="Recall" stroke="#A78BFA" strokeWidth={2} />
                                    <Line type="monotone" dataKey="F1" stroke="#34D399" strokeWidth={2} />
                                  </LineChart>
                                </ResponsiveContainer>
                              </div>
                              <div className="chart-data-scroll">
                                <table className="chart-data-table">
                                  <caption>Detector precision, recall, and F1 values</caption>
                                  <thead><tr><th>Detector</th><th>Precision</th><th>Recall</th><th>F1</th></tr></thead>
                                  <tbody>{detectorChartData.map((row) => (
                                    <tr key={row.detector}>
                                      <td>{row.detector}</td><td>{formatPercent(row.Precision)}</td>
                                      <td>{formatPercent(row.Recall)}</td><td>{formatPercent(row.F1)}</td>
                                    </tr>
                                  ))}</tbody>
                                </table>
                              </div>
                            </>
                          ) : <p className="empty-inline">Detector precision, recall, and F1 values are not available yet.</p>}
                        </article>

                        <article className="chart-card" aria-labelledby="rca-chart-heading">
                          <div className="chart-card-heading">
                            <div>
                              <h3 id="rca-chart-heading">RCA ablation comparison</h3>
                              <p>Top-1 accuracy, Top-3 accuracy, and mean reciprocal rank by RCA variant.</p>
                            </div>
                            <label className="field-label">
                              Detector
                              <select
                                value={rcaChartDetector}
                                onChange={(event) => setSelectedEvaluationDetector(event.target.value)}
                                disabled={rcaChartDetectorOptions.length === 0}
                              >
                                {rcaChartDetectorOptions.map((detector) => (
                                  <option key={detector} value={detector}>{formatDetectorName(detector)}</option>
                                ))}
                              </select>
                            </label>
                          </div>
                          {hasRcaChartData ? (
                            <>
                              <div
                                className="chart-plot"
                                role="img"
                                aria-label={`RCA ablation chart for ${rcaChartDetector}, with Top-1 accuracy, Top-3 accuracy, and mean reciprocal rank by RCA variant.`}
                              >
                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
                                  <LineChart data={rcaChartData} margin={{ top: 12, right: 18, left: 4, bottom: 58 }}>
                                    <CartesianGrid stroke={CHART_GRID_COLOR} strokeDasharray="3 3" />
                                    <XAxis dataKey="method" interval={0} angle={-18} textAnchor="end" height={68} tick={{ fill: CHART_TICK_COLOR, fontSize: 9 }} />
                                    <YAxis domain={[0, 1]} tickFormatter={formatPercent} tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }} width={52} />
                                    <Tooltip formatter={(value) => formatPercent(value)} contentStyle={CHART_TOOLTIP_STYLE} />
                                    <Legend wrapperStyle={{ color: CHART_TICK_COLOR }} />
                                    <Line type="monotone" dataKey="top1Accuracy" name="Top-1 accuracy" stroke="#22D3EE" strokeWidth={2} />
                                    <Line type="monotone" dataKey="top3Accuracy" name="Top-3 accuracy" stroke="#A78BFA" strokeWidth={2} />
                                    <Line type="monotone" dataKey="meanReciprocalRank" name="MRR" stroke="#34D399" strokeWidth={2} />
                                  </LineChart>
                                </ResponsiveContainer>
                              </div>
                              <div className="chart-data-scroll">
                                <table className="chart-data-table">
                                  <caption>RCA ablation values for {rcaChartDetector}</caption>
                                  <thead><tr><th>RCA variant</th><th>Top-1 accuracy</th><th>Top-3 accuracy</th><th>MRR</th></tr></thead>
                                  <tbody>{rcaChartData.map((row) => (
                                    <tr key={row.method}>
                                      <td>{row.method}</td><td>{formatPercent(row.top1Accuracy)}</td>
                                      <td>{formatPercent(row.top3Accuracy)}</td><td>{formatPercent(row.meanReciprocalRank)}</td>
                                    </tr>
                                  ))}</tbody>
                                </table>
                              </div>
                            </>
                          ) : <p className="empty-inline">RCA ablation metrics are not available yet.</p>}
                        </article>

                        <article className="chart-card" aria-labelledby="correlation-chart-heading">
                          <div className="chart-card-heading">
                            <div>
                              <h3 id="correlation-chart-heading">Alert-correlation summary</h3>
                              <p>Aggregate alerts before and after grouping across the selected evaluation batch.</p>
                            </div>
                          </div>
                          {hasAlertCorrelationData ? (
                            <>
                              <div
                                className="chart-plot chart-plot-short"
                                role="img"
                                aria-label={`Alert correlation chart: ${alertCorrelationMetrics.rawAlertCount} raw alerts, ${alertCorrelationMetrics.groupedIncidentCount} grouped incidents, ${formatPercent(alertCorrelationMetrics.alertReductionRatio)} alert reduction.`}
                              >
                                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
                                  <BarChart
                                    data={[
                                      { stage: 'Raw alerts', count: alertCorrelationMetrics.rawAlertCount },
                                      { stage: 'Grouped incidents', count: alertCorrelationMetrics.groupedIncidentCount }
                                    ]}
                                    margin={{ top: 12, right: 18, left: 4, bottom: 8 }}
                                  >
                                    <CartesianGrid stroke={CHART_GRID_COLOR} strokeDasharray="3 3" />
                                    <XAxis dataKey="stage" tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }} />
                                    <YAxis allowDecimals={false} tick={{ fill: CHART_TICK_COLOR, fontSize: 10 }} width={48} />
                                    <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                                    <Legend wrapperStyle={{ color: CHART_TICK_COLOR }} />
                                    <Bar dataKey="count" name="Count" fill="#38BDF8" radius={[5, 5, 0, 0]} />
                                  </BarChart>
                                </ResponsiveContainer>
                              </div>
                              <p className="chart-correlation-summary">
                                Raw alerts: <strong>{alertCorrelationMetrics.rawAlertCount}</strong>
                                <span aria-hidden="true"> · </span>
                                Grouped incidents: <strong>{alertCorrelationMetrics.groupedIncidentCount}</strong>
                                <span aria-hidden="true"> · </span>
                                Alert reduction: <strong>{formatPercent(alertCorrelationMetrics.alertReductionRatio)}</strong>
                              </p>
                              <div className="chart-data-scroll">
                                <table className="chart-data-table">
                                  <caption>Alert-correlation totals</caption>
                                  <thead><tr><th>Measure</th><th>Value</th></tr></thead>
                                  <tbody>
                                    <tr><td>Raw alerts</td><td>{alertCorrelationMetrics.rawAlertCount}</td></tr>
                                    <tr><td>Grouped incidents</td><td>{alertCorrelationMetrics.groupedIncidentCount}</td></tr>
                                    <tr><td>Alert reduction ratio</td><td>{formatPercent(alertCorrelationMetrics.alertReductionRatio)}</td></tr>
                                  </tbody>
                                </table>
                              </div>
                            </>
                          ) : <p className="empty-inline">Alert-correlation metrics will appear after evaluation runs complete.</p>}
                        </article>
                      </>
                    ) : (
                      <p className="empty-inline" role={['queued', 'running'].includes(selectedEvaluation.status) ? 'status' : undefined}>
                        {['queued', 'running'].includes(selectedEvaluation.status)
                          ? 'Evaluation charts will update as aggregate metrics become available.'
                          : 'No aggregate charts are available for this evaluation.'}
                      </p>
                    )}
                  </>
                )}
              </section>
              )}
              </Suspense>
            </section>
            )}

            {latestRun && (
              <section className="latest-run-panel" hidden={activeView !== 'telemetry'} aria-labelledby="latest-run-heading">
                <div className="panel-title-row">
                  <div>
                    <p className="eyebrow">SELECTED SCENARIO RUN</p>
                    <h2 id="latest-run-heading">{latestRun.scenario?.name || 'Scenario run telemetry'}</h2>
                    <p className="subtle-copy">
                      Scenario and persisted recovery samples for run{' '}
                      <code className="id-tag" title={latestRun.runId}>
                        {formatShortId(latestRun.runId)}
                      </code>
                    </p>
                  </div>
                  <span className="detector-chip">{latestRun.selectedDetector || 'Detector not reported'}</span>
                </div>
                {latestRunTelemetry.length === 0 ? (
                  <p className="empty-inline">No latest-run telemetry is available.</p>
                ) : (
                  <>
                    <div className="scenario-samples-toolbar">
                      <p>Flagged samples appear first for {formatDetectorName(latestRun.selectedDetector)}.</p>
                      <div className="sample-filter-toggle" role="group" aria-label="Scenario telemetry filter">
                        <button
                          type="button"
                          aria-pressed={anomaliesOnly}
                          className={anomaliesOnly ? 'is-selected' : ''}
                          onClick={() => setAnomaliesOnly(true)}
                        >
                          Anomalies only
                        </button>
                        <button
                          type="button"
                          aria-pressed={!anomaliesOnly}
                          className={!anomaliesOnly ? 'is-selected' : ''}
                          onClick={() => setAnomaliesOnly(false)}
                        >
                          All samples
                        </button>
                      </div>
                    </div>
                    <div className="table-scroll">
                      <table className="compact-table">
                        <thead><tr><th>Service</th><th>Metric</th><th>Value</th><th>Generator severity</th><th>Detector flag</th><th>Time</th></tr></thead>
                        <tbody>
                          {visibleScenarioTelemetryRows.map(({ item, detectorResult, detected }, index) => (
                            <tr
                              className={detected ? 'is-anomalous' : ''}
                              key={item.id ?? `${item.service}-${index}`}
                            >
                              <td>{formatServiceName(item.service)}</td>
                              <td>{item.metric_name ?? item.metricName ?? item.type ?? '—'}</td>
                              <td>{formatMetricValue(item.metric_name ?? item.metricName ?? item.type, item.metric_value ?? item.metricValue)}</td>
                              <td><span className={`severity-tag ${severityClass(item.severity)}`}>{item.severity || 'Unknown'}</span></td>
                              <td>
                                <span className={`detector-flag${detected ? ' is-flagged' : ''}`}>
                                  {!detectorResult
                                    ? 'Not evaluated'
                                    : detected
                                      ? 'Flagged anomaly'
                                      : 'Not flagged'}
                                </span>
                                {detected && detectorResult?.severity && (
                                  <span className={`severity-tag ${severityClass(detectorResult.severity)}`}>
                                    {detectorResult.severity}
                                  </span>
                                )}
                              </td>
                              <td><time dateTime={item.timestamp}>{formatTimestampWithSeconds(item.timestamp)}</time></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {visibleScenarioTelemetryRows.length === 0 && (
                      <p className="empty-inline">No samples were flagged by the selected detector.</p>
                    )}
                    <p className="chart-note">
                      Generator severity describes the simulated observation. The selected detector result describes whether the selected detector classified that observation as anomalous.
                    </p>
                  </>
                )}
              </section>
            )}

            <section className="prediction-panel" hidden={activeView !== 'telemetry'} aria-labelledby="predictions-heading">
              <div className="panel-title-row">
                <div>
                  <p className="eyebrow">TELEMETRY FORECAST</p>
                  <h2 id="predictions-heading">Degradation predictions</h2>
                  <p className="subtle-copy">
                    Linear trend estimates from recent run telemetry; estimates are not confirmed incidents.
                  </p>
                </div>
                <span className="count-label">{visiblePredictions.length}</span>
              </div>

              <div className="prediction-controls">
                <label className="field-label">
                  Scenario run
                  <select
                    value={selectedRunId || ''}
                    onChange={(event) => selectRun(event.target.value)}
                    disabled={runs.length === 0}
                  >
                    <option value="">Select a run</option>
                    {runs.map((run) => (
                      <option key={run.runId} value={run.runId}>
                        {getScenarioForRun(run, scenarios)?.name || run.scenarioName || run.scenario?.name || run.scenario || run.scenarioId} · {formatTimestamp(run.startedAt)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-label">
                  Service
                  <select
                    value={selectedPredictionService}
                    onChange={(event) => setSelectedPredictionService(event.target.value)}
                    disabled={predictionServices.length === 0}
                  >
                    <option value="">Select a service</option>
                    {predictionServices.map((service) => (
                      <option key={service} value={service}>{formatServiceName(service)}</option>
                    ))}
                  </select>
                </label>
                <label className="field-label">
                  Metric
                  <select
                    value={selectedPredictionMetric}
                    onChange={(event) => setSelectedPredictionMetric(event.target.value)}
                    disabled={predictionMetrics.length === 0}
                  >
                    <option value="">Select a metric</option>
                    {predictionMetrics.map((metric) => (
                      <option key={metric} value={metric}>{metric}</option>
                    ))}
                  </select>
                </label>
                <button
                  className="run-button is-accent"
                  type="button"
                  onClick={createPrediction}
                  disabled={
                    creatingPrediction ||
                    loadingRunDetail ||
                    !selectedRunId ||
                    !selectedPredictionService ||
                    !selectedPredictionMetric
                  }
                >
                  {creatingPrediction ? 'Generating…' : 'Generate Forecast →'}
                </button>
              </div>

              {loadingPredictions && <p className="empty-inline" role="status">Loading saved estimates…</p>}
              {loadingRunDetail && <p className="empty-inline" role="status">Loading telemetry for the selected run…</p>}
              {renderRequestError('predictions', 'Saved predictions')}
              {renderRequestError('predictionCreate', 'Prediction request')}
              {!loadingPredictions && !loadingRunDetail && !requestErrors.predictions &&
                !requestErrors.runDetail && runs.length === 0 && (
                  <p className="empty-inline">Run a scenario to make its telemetry available for estimates.</p>
              )}
              {!loadingPredictions && !loadingRunDetail && !requestErrors.predictions &&
                !requestErrors.runDetail && runs.length > 0 && predictionChoices.length === 0 && (
                  <p className="empty-inline">No supported metric samples are available for this run.</p>
              )}
              {!loadingPredictions && !requestErrors.predictions && visiblePredictions.length === 0 &&
                predictionChoices.length > 0 && (
                  <p className="empty-inline">No estimate for this selection yet. Choose a run, service, and metric, then create an estimate.</p>
              )}
              {visiblePredictions.length > 0 && (
                <div className="prediction-results">
                  {visiblePredictions.map((prediction) => (
                    <article className="prediction-card" key={prediction.predictionId}>
                      <div className="prediction-card-heading">
                        <strong>{formatServiceName(prediction.service)} · {prediction.metric}</strong>
                        <span>Estimate</span>
                      </div>
                      <div className="prediction-values">
                        <div><span>Current value</span><strong>{formatMetricValue(prediction.metric, prediction.currentValue)}</strong></div>
                        <div><span>Threshold</span><strong>{formatMetricValue(prediction.metric, prediction.threshold)}</strong></div>
                        <div><span>Predicted in {prediction.forecastHorizonSeconds}s</span><strong>{formatMetricValue(prediction.metric, prediction.predictedValue)}</strong></div>
                        <div><span>Predicted crossing</span><strong>{prediction.predictedCrossingTime ? formatTimestamp(prediction.predictedCrossingTime) : 'Not determinable'}</strong></div>
                        <div><span>Time to threshold</span><strong>
                          {prediction.timeToThresholdSeconds === 0
                            ? 'Threshold already reached'
                            : prediction.timeToThresholdSeconds == null
                              ? 'No upward crossing estimated'
                              : `${prediction.timeToThresholdSeconds.toFixed(1)} seconds`}
                        </strong></div>
                        <div><span>Trend confidence</span><strong>{(prediction.confidence * 100).toFixed(0)}%</strong></div>
                        <div><span>Fit uncertainty (RMSE)</span><strong>{formatMetricValue(prediction.metric, prediction.uncertainty)}</strong></div>
                      </div>
                      <p className="forecast-estimate-note">A forecast is an estimate based on recent telemetry, not a confirmed incident.</p>
                      <p className="prediction-disclaimer">
                        {prediction.label}; trend method: {prediction.method}. Generated {formatTimestamp(prediction.generatedAt)}.
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {activeView === 'remediation' && (
              <section className="selected-incident-control" aria-label="Select incident for remediation">
                <label className="field-label">
                  Selected incident
                  <select
                    value={selectedIncidentId || ''}
                    onChange={(event) => setSelectedIncidentId(event.target.value || null)}
                    disabled={incidents.length === 0}
                  >
                    <option value="">Select an incident</option>
                    {incidents.map((incident) => (
                      <option key={incident.id} value={incident.id}>
                        {incident.title || `Incident ${incident.id}`}
                      </option>
                    ))}
                  </select>
                </label>
                {incidents.length === 0 && (
                  <p className="empty-inline">No incidents are available for remediation.</p>
                )}
              </section>
            )}

            <section
              className="incident-workspace"
              hidden={
                !['incidents', 'rca', 'remediation'].includes(activeView) ||
                (activeView === 'rca' && rcaTab !== 'single')
              }
              aria-label="Incident investigation"
            >
              <aside className="incident-list-panel" hidden={activeView !== 'incidents'} aria-labelledby="incident-list-heading">
                <div className="panel-title-row">
                  <div><p className="eyebrow">INVESTIGATION QUEUE</p><h2 id="incident-list-heading">Incidents</h2></div>
                  <span className="count-label">{orderedIncidents.length}/{incidents.length}</span>
                </div>
                <div className="incident-filter-controls" aria-label="Incident filters">
                  <label className="field-label incident-search-label">
                    Search incidents
                    <input
                      type="search"
                      value={incidentSearch}
                      onChange={(event) => setIncidentSearch(event.target.value)}
                      placeholder="ID, title, run, service, alert type"
                    />
                  </label>
                  <button
                    className="filter-disclosure-button"
                    type="button"
                    aria-expanded={incidentFiltersOpen}
                    aria-controls="incident-filter-panel"
                    onClick={() => setIncidentFiltersOpen((current) => !current)}
                  >
                    {incidentFiltersOpen ? 'Hide filters' : 'Filters'} · 8
                  </button>
                  {incidentFiltersOpen && (
                  <div className="incident-filter-panel" id="incident-filter-panel">
                    <div className="incident-filter-grid">
                    <label className="field-label">
                      Status
                      <select value={incidentStatusFilter} onChange={(event) => setIncidentStatusFilter(event.target.value)}>
                        <option value="">All statuses</option>
                        {[...new Set(incidents.map((incident) => String(incident.status || '').toLowerCase()).filter(Boolean))]
                          .sort().map((status) => <option key={status} value={status}>{status}</option>)}
                      </select>
                    </label>
                    <label className="field-label">
                      Severity
                      <select value={incidentSeverityFilter} onChange={(event) => setIncidentSeverityFilter(event.target.value)}>
                        <option value="">All severities</option>
                        {['critical', 'warning', 'info', 'unknown'].map((severity) =>
                          <option key={severity} value={severity}>{severity}</option>)}
                      </select>
                    </label>
                    <label className="field-label">
                      Scenario
                      <select value={incidentScenarioFilter} onChange={(event) => setIncidentScenarioFilter(event.target.value)}>
                        <option value="">All scenarios</option>
                        {incidentFilterOptions.scenarios.map((scenarioId) => (
                          <option key={scenarioId} value={scenarioId}>
                            {scenarios.find((scenario) => scenario.id === scenarioId)?.name || scenarioId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field-label">
                      Detector
                      <select value={incidentDetectorFilter} onChange={(event) => setIncidentDetectorFilter(event.target.value)}>
                        <option value="">All detectors</option>
                        {incidentFilterOptions.detectors.map((detector) =>
                          <option key={detector} value={detector}>{detector}</option>)}
                      </select>
                    </label>
                    <label className="field-label">
                      Service
                      <select value={incidentServiceFilter} onChange={(event) => setIncidentServiceFilter(event.target.value)}>
                        <option value="">All services</option>
                        {incidentFilterOptions.services.map((service) => (
                          <option key={service} value={service}>{formatServiceName(service)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field-label">
                      Sort by
                      <select value={incidentSort} onChange={(event) => setIncidentSort(event.target.value)}>
                        <option value="newest">Newest first</option>
                        <option value="oldest">Oldest first</option>
                        <option value="severity">Severity</option>
                        <option value="alerts">Linked-alert count</option>
                      </select>
                    </label>
                    <label className="field-label">
                      From
                      <input type="datetime-local" value={incidentFromFilter} onChange={(event) => setIncidentFromFilter(event.target.value)} />
                    </label>
                    <label className="field-label">
                      To
                      <input type="datetime-local" value={incidentToFilter} onChange={(event) => setIncidentToFilter(event.target.value)} />
                    </label>
                    </div>
                    <button
                      type="button"
                      className="incident-clear-filters"
                      onClick={() => {
                        setIncidentSearch('');
                        setIncidentStatusFilter('');
                        setIncidentSeverityFilter('');
                        setIncidentScenarioFilter('');
                        setIncidentDetectorFilter('');
                        setIncidentServiceFilter('');
                        setIncidentFromFilter('');
                        setIncidentToFilter('');
                        setIncidentSort('newest');
                      }}
                    >
                      Clear filters
                    </button>
                  </div>
                  )}
                </div>
                {renderRequestError('incidents', 'Incidents')}
                {loadingInitial && <p className="empty-inline" role="status">Loading incidents…</p>}
                {incidentDateRangeInvalid && (
                  <p className="request-error" role="status">The start time must be before or equal to the end time.</p>
                )}
                {!loadingInitial && !requestErrors.incidents && orderedIncidents.length === 0 ? (
                  <p className="empty-inline">
                    {incidentDateRangeInvalid
                      ? 'No incidents match an invalid time range.'
                      : incidents.length === 0
                      ? 'No incidents are available.'
                      : 'No incidents match the current search and filters.'}
                  </p>
                ) : !requestErrors.incidents && (
                  <ul className="incident-list">
                    {orderedIncidents.map((incident) => {
                      const incidentAlerts = getLinkedAlerts(incident, alerts);
                      const evidence = getIncidentEvidence(incident, incidentAlerts);
                      const services = getObservedServices(evidence, incidentAlerts);
                      const incidentSeverity = getIncidentSeverity(incident, incidentAlerts);
                      const count = new Set([
                        ...(incident.alertIds || []).map(String),
                        ...incidentAlerts.map((alert) => String(alert.id))
                      ]).size;
                      const selected = sameId(incident.id, selectedIncidentId);

                      return (
                        <li key={String(incident.id)}>
                          <button
                            type="button"
                            className={`incident-select${selected ? ' is-selected' : ''}`}
                            aria-current={selected ? 'true' : undefined}
                            onClick={() => setSelectedIncidentId(String(incident.id))}
                          >
                            <span className="incident-select-heading">
                                    <strong>{incident.title || `Incident ${formatShortId(incident.id)}`}</strong>
                              <span className={`status-tag status-${String(incident.status || 'unknown').toLowerCase()}`}>{incident.status || 'Unknown'}</span>
                            </span>
                            <span className={`severity-tag ${severityClass(incidentSeverity)}`}>{incidentSeverity}</span>
                            <span className="incident-select-meta">
                              {services.length > 0 ? services.map(formatServiceName).join(', ') : 'Observed services unavailable'}
                            </span>
                            <span className="incident-select-foot">
                              <span>{count} linked alert{count === 1 ? '' : 's'}</span>
                              <span>{getTimestampRange(evidence)}</span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </aside>

              <section className="incident-detail" aria-labelledby="incident-detail-heading">
                {!selectedIncident ? (
                  <div className="selection-prompt">
                    <span className="prompt-rule" aria-hidden="true" />
                    <p className="eyebrow">INCIDENT DETAIL</p>
                    <h2 id="incident-detail-heading">Select an incident</h2>
                    <p>{activeView === 'remediation'
                      ? 'Choose an incident above to review and operate its simulated remediation workflow.'
                      : 'Choose an incident from the investigation queue to inspect its linked evidence and RCA ranking.'}</p>
                  </div>
                ) : (
                  <>
                    <header className="incident-header">
                      <div>
                        <p className="eyebrow">INCIDENT DETAIL</p>
                        <h2 id="incident-detail-heading">{selectedIncident.title || `Incident ${selectedIncident.id}`}</h2>
                        <p className="incident-id">
                          ID <span className="id-tag" title={String(selectedIncident.id)}>{formatShortId(selectedIncident.id)}</span>
                          {selectedIncident.runId && (
                            <> · Run <span className="id-tag" title={selectedIncident.runId}>{formatShortId(selectedIncident.runId)}</span></>
                          )}
                        </p>
                      </div>
                      <span className={`status-tag status-${String(selectedIncident.status || 'unknown').toLowerCase()}`}>{selectedIncident.status || 'Unknown status'}</span>
                    </header>

                    <div className="incident-facts" hidden={activeView !== 'incidents'}>
                      <div>
                        <span>Affected services</span>
                        <strong>{observedServices.length || '—'}</strong>
                        <small>{observedServices.length > 0 ? observedServices.map(formatServiceName).join(', ') : 'No linked service evidence'}</small>
                      </div>
                      <div>
                        <span>Raw alerts → grouped alerts</span>
                        <strong>{incidentRawAlertCount} → {incidentGroupedAlertCount}</strong>
                        <small>{incidentDuplicateSuppressedCount} duplicates suppressed</small>
                      </div>
                      <div>
                        <span>Status</span>
                        <strong>
                          <span className={`status-tag status-${String(selectedIncident.status || 'unknown').toLowerCase()}`}>
                            {selectedIncident.status || 'Unknown'}
                          </span>
                        </strong>
                        <small>{getTimestampRange(incidentEvidence)}</small>
                      </div>
                      <div>
                        <span>Top RCA hypothesis</span>
                        <strong>{formatServiceName(orderedRanking[0]?.service)}</strong>
                        <small>Ranked from linked evidence; unconfirmed</small>
                      </div>
                    </div>
                    <p className="correlation-settings-caption" hidden={activeView !== 'incidents'}>
                      Correlation settings: {selectedIncident.correlationWindowSeconds ?? correlationSettings.incidentWindowSeconds}s incident ·
                      {' '}{selectedIncident.deduplicationWindowSeconds ?? correlationSettings.deduplicationWindowSeconds}s deduplication ·
                      {' '}{selectedIncident.maxAlertsPerIncident ?? correlationSettings.maxAlertsPerIncident} max alerts ·
                      {' '}{(selectedIncident.dependencyPathsInfluenceGrouping ?? correlationSettings.dependencyPathsInfluenceGrouping) ? 'dependency grouping enabled' : 'dependency grouping disabled'}
                    </p>

                    <section className="incident-topology" hidden={activeView !== 'incidents'} aria-labelledby="incident-topology-heading">
                      <div className="section-heading incident-topology-heading">
                        <div>
                          <p className="eyebrow">DEPENDENCY MAP</p>
                          <h3 id="incident-topology-heading">Incident topology</h3>
                          <p>
                            Arrows show {topologyDirection === 'propagation'
                              ? 'fault propagation from dependencies to dependents'
                              : 'dependent service → dependency'}.
                            {' '}Evidence services and the leading RCA hypothesis are highlighted.
                          </p>
                        </div>
                        <button
                          type="button"
                          className="direction-toggle-button"
                          onClick={() => setTopologyDirection((current) =>
                            current === 'propagation' ? 'dependency' : 'propagation'
                          )}
                        >
                          {topologyDirection === 'propagation'
                            ? 'Fault propagation →'
                            : 'Depends on →'}
                        </button>
                      </div>
                      {requestErrors.topology ? (
                        <p className="empty-inline">Topology graph is unavailable because the topology request failed.</p>
                      ) : graphComponents.length === 0 ? (
                        <p className="empty-inline">No relevant topology components are available for this incident.</p>
                      ) : (
                        <>
                          <div className="incident-topology-scroll" role="region" aria-label="Scrollable incident dependency graph" tabIndex="0">
                            <svg
                              className="incident-topology-graph"
                              viewBox="0 0 860 215"
                              role="img"
                              aria-labelledby="incident-topology-heading incident-topology-description"
                            >
                              <desc id="incident-topology-description">
                                Dependency graph showing services related to this incident. Arrows point {topologyDirection === 'propagation'
                                  ? 'from dependencies to dependent services in fault propagation order.'
                                  : 'from dependent services to the services they depend on.'}
                              </desc>
                              <defs>
                                <marker id="incident-topology-arrow-inactive" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                                  <path className="topology-arrow-inactive" d="M 0 0 L 10 5 L 0 10 z" />
                                </marker>
                                <marker id="incident-topology-arrow-active" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                                  <path className="topology-arrow-active" d="M 0 0 L 10 5 L 0 10 z" />
                                </marker>
                                <marker id="incident-topology-arrow-hypothesis" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                                  <path className="topology-arrow-hypothesis" d="M 0 0 L 10 5 L 0 10 z" />
                                </marker>
                              </defs>
                              {graphDependencies.map((edge) => {
                                const fromId = topologyDirection === 'propagation'
                                  ? edge.dependency
                                  : edge.dependent;
                                const toId = topologyDirection === 'propagation'
                                  ? edge.dependent
                                  : edge.dependency;
                                const from = graphLayout[fromId];
                                const to = graphLayout[toId];
                                if (!from || !to) return null;
                                const targetIsRight = from.x < to.x;
                                const startX = targetIsRight ? from.x + 130 : from.x;
                                const startY = from.y + 21;
                                const endX = targetIsRight ? to.x : to.x + 130;
                                const endY = to.y + 21;
                                const isActive = graphFocalServices.has(edge.dependent) &&
                                  graphFocalServices.has(edge.dependency);
                                const isHypothesisFlow = isActive && fromId === leadingRcaCandidate;
                                const markerId = !isActive
                                  ? 'incident-topology-arrow-inactive'
                                  : isHypothesisFlow
                                    ? 'incident-topology-arrow-hypothesis'
                                    : 'incident-topology-arrow-active';
                                const motionPath = `M ${startX},${startY} L ${endX},${endY}`;
                                return (
                                  <g
                                    key={`${edge.dependent}-${edge.dependency}`}
                                    className={`topology-edge-group${isActive ? ' is-active' : ' is-inactive'}${isHypothesisFlow ? ' is-hypothesis-flow' : ''}`}
                                  >
                                    <line
                                      className={`topology-edge${isActive ? ' is-active' : ' is-inactive'}${isHypothesisFlow ? ' is-hypothesis-flow' : ''}`}
                                      x1={startX}
                                      y1={startY}
                                      x2={endX}
                                      y2={endY}
                                      markerEnd={`url(#${markerId})`}
                                    >
                                      <title>{topologyDirection === 'propagation'
                                        ? `${formatServiceName(edge.dependency)} propagates to ${formatServiceName(edge.dependent)}`
                                        : `${formatServiceName(edge.dependent)} depends on ${formatServiceName(edge.dependency)}`}</title>
                                    </line>
                                    {isActive && (
                                      <circle
                                        className={`topology-flow-pulse${isHypothesisFlow ? ' is-hypothesis-flow' : ''}`}
                                        aria-hidden="true"
                                        cx={prefersReducedMotion ? (startX + endX) / 2 : 0}
                                        cy={prefersReducedMotion ? (startY + endY) / 2 : 0}
                                        r="3.5"
                                      >
                                        {!prefersReducedMotion && (
                                          <animateMotion
                                            dur="1.8s"
                                            repeatCount="indefinite"
                                            path={motionPath}
                                          />
                                        )}
                                      </circle>
                                    )}
                                  </g>
                                );
                              })}
                              {graphComponents.map((component) => {
                                const position = graphLayout[component.id];
                                if (!position) return null;
                                const hasEvidence = observedServices.includes(component.id);
                                const isHypothesis = component.id === leadingRcaCandidate;
                                return (
                                  <g
                                    key={component.id}
                                    className={`topology-node${hasEvidence ? ' has-evidence' : ''}${isHypothesis ? ' is-hypothesis' : ''}`}
                                  >
                                    <title>
                                      {component.name}
                                      {hasEvidence ? ', present in linked evidence' : ''}
                                      {isHypothesis ? ', leading RCA hypothesis, not confirmed' : ''}
                                    </title>
                                    {isHypothesis && (
                                      <rect
                                        className="topology-hypothesis-ring"
                                        x={position.x - 4}
                                        y={position.y - 4}
                                        width="138"
                                        height="50"
                                        rx="11"
                                      />
                                    )}
                                    <rect x={position.x} y={position.y} width="130" height="42" rx="7" />
                                    <text x={position.x + 65} y={position.y + 25} textAnchor="middle">
                                      {component.name}
                                    </text>
                                    {isHypothesis && (
                                      <text
                                        className="topology-hypothesis-label"
                                        x={position.x + 65}
                                        y={position.y - 5}
                                        textAnchor="middle"
                                      >
                                        RCA HYPOTHESIS
                                      </text>
                                    )}
                                  </g>
                                );
                              })}
                            </svg>
                          </div>
                          <ul className="topology-legend" aria-label="Topology graph legend">
                            <li><span className="legend-evidence" /> Present in linked evidence</li>
                            <li><span className="legend-hypothesis" /> Leading RCA hypothesis (unconfirmed)</li>
                          </ul>
                          <div className="topology-mesh-label">Unified Dependency Mesh</div>
                        </>
                      )}
                    </section>

                    <div className="detail-grid" hidden={activeView !== 'incidents'}>
                      <section className="detail-section" aria-labelledby="timeline-heading">
                        <div className="section-heading"><p className="eyebrow">LINKED EVIDENCE</p><h3 id="timeline-heading">Incident timeline</h3></div>
                        {incidentEvidence.length === 0 ? (
                          <p className="empty-inline">No linked alert evidence is available for this incident.</p>
                        ) : (
                          <ol className="evidence-timeline">
                            {[...incidentEvidence].sort((first, second) =>
                              new Date(first.timestamp || 0).getTime() - new Date(second.timestamp || 0).getTime()
                            ).map((item) => (
                              <li key={item.key}>
                                <span className="timeline-marker" aria-hidden="true" />
                                <div className="timeline-entry">
                                  <div className="timeline-entry-heading">
                                    <strong>{formatServiceName(item.service)}</strong>
                                    <span className={`severity-tag ${severityClass(item.severity)}`}>{item.severity || 'Unknown severity'}</span>
                                  </div>
                                  <p>{item.message || item.metricName || 'Alert evidence'}</p>
                                  <div className="timeline-meta">
                                    <span>{item.metricName || 'Metric unavailable'}: {item.metricValue ?? 'Value unavailable'}</span>
                                    <time dateTime={item.timestamp}>{formatTimestampWithSeconds(item.timestamp)}</time>
                                  </div>
                                  {item.alertId != null && (
                                    <small>
                                      Alert <span className="id-tag" title={String(item.alertId)}>{formatShortId(item.alertId)}</span>
                                      {item.occurrenceCount > 1 ? ` · ${item.occurrenceCount} occurrences` : ''}
                                    </small>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </section>

                      <section className="detail-section topology-context" aria-labelledby="dependency-heading">
                        <div className="section-heading"><p className="eyebrow">SERVICE GRAPH</p><h3 id="dependency-heading">Dependency context</h3></div>
                        {topology.components.length === 0 && requestErrors.topology ? (
                          <p className="empty-inline">Topology context is unavailable because the topology request failed.</p>
                        ) : relevantDependencies.length === 0 ? (
                          <p className="empty-inline">No topology edges connect the services represented in this evidence.</p>
                        ) : (
                          <ul className="dependency-list">
                            {relevantDependencies.map((edge, index) => (
                              <li key={`${edge.dependent}-${edge.dependency}-${index}`}>
                                <span>{formatServiceName(edge.dependent)}</span>
                                <span className="dependency-verb">depends on</span>
                                <span>{formatServiceName(edge.dependency)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <p className="graph-note">
                          Edges show {topologyDirection === 'propagation'
                            ? 'fault propagation order →'
                            : 'service depends on →'}.
                        </p>
                      </section>
                    </div>

                    <section className="controlled-remediation" hidden={activeView !== 'remediation'} aria-labelledby="remediation-heading">
                      <div className="section-heading">
                        <p className="eyebrow">OPERATOR APPROVAL REQUIRED</p>
                        <h3 id="remediation-heading">Controlled remediation</h3>
                        <p>All actions and recovery telemetry are simulated. No infrastructure is changed.</p>
                      </div>

                      {loadingRemediation && (
                        <p className="empty-inline" role="status">Loading remediation and audit details…</p>
                      )}
                      {renderRequestError('remediation', 'Controlled remediation')}
                      {remediationMessage && (
                        <p className="remediation-confirmation" role="status">{remediationMessage}</p>
                      )}

                      {!loadingRemediation && !requestErrors.remediation && !remediationBundle && (
                        <div className="remediation-empty">
                          <p className="empty-inline">No recommendation has been requested for this incident.</p>
                          <button
                            className="run-button"
                            type="button"
                            onClick={() => performRemediationAction('recommend')}
                            disabled={Boolean(remediationAction)}
                          >
                            {remediationAction === 'recommend'
                              ? 'Preparing simulated recommendation…'
                              : 'Request simulated recommendation'}
                          </button>
                        </div>
                      )}

                      {remediationBundle?.remediation && (() => {
                        const remediation = remediationBundle.remediation;
                        const recovery = remediation.recoveryResult;
                        const actionInProgress = Boolean(remediationAction);
                        const remediationId = remediation.remediationId;
                        const beforeSnapshot = sameId(
                          remediationBeforeSnapshot?.remediationId,
                          remediationId
                        ) ? remediationBeforeSnapshot : null;
                        const runDetailId = latestRun?.run?.runId || latestRun?.runId;
                        const remediationRun = sameId(runDetailId, remediation.runId)
                          ? latestRun
                          : null;
                        const runTelemetry = remediationRun?.telemetryRecords ||
                          remediationRun?.telemetry || [];
                        const detectorName = remediationRun?.selectedDetector ||
                          remediationRun?.run?.detector || selectedIncident?.detector;
                        const targetSamples = runTelemetry.filter((item) =>
                          item.service === remediation.targetService &&
                          (item.metric_name ?? item.metricName) === remediation.targetMetric &&
                          !item.isRecoveryTelemetry &&
                          (item.metric_value ?? item.metricValue) != null &&
                          (item.metric_value ?? item.metricValue) !== '' &&
                          Number.isFinite(Number(item.metric_value ?? item.metricValue))
                        );
                        const peakAnomalousSample = targetSamples
                          .filter((item) =>
                            getDetectorOutcome(item, detectorName)?.flagged === true
                          )
                          .reduce((peak, item) =>
                            !peak ||
                            Number(item.metric_value ?? item.metricValue) >
                              Number(peak.metric_value ?? peak.metricValue)
                              ? item
                              : peak,
                          null);
                        const recordedPreActionSample = targetSamples.find((item) =>
                          recovery?.preActionTimestamp &&
                          new Date(item.timestamp).getTime() ===
                            new Date(recovery.preActionTimestamp).getTime()
                        );
                        const preActionSample = peakAnomalousSample || recordedPreActionSample;
                        const preActionValue = peakAnomalousSample
                          ? Number(peakAnomalousSample.metric_value ?? peakAnomalousSample.metricValue)
                          : recovery?.preActionValue;
                        const recoveryTelemetrySample = runTelemetry.find((item) =>
                          sameId(item.id, remediation.executionResult?.telemetryId)
                        ) || runTelemetry.find((item) =>
                          item.isRecoveryTelemetry &&
                          item.service === remediation.targetService &&
                          (item.metric_name ?? item.metricName) === remediation.targetMetric
                        );
                        const postActionValue = recoveryTelemetrySample?.metric_value ??
                          recoveryTelemetrySample?.metricValue ??
                          recovery?.observedValue;
                        const beforeDetectorOutcome = preActionSample
                          ? getDetectorOutcome(preActionSample, detectorName)
                          : null;
                        const afterDetectorOutcome = recoveryTelemetrySample
                          ? getDetectorOutcome(recoveryTelemetrySample, detectorName)
                          : null;
                        const remediationAuditRecords = auditEntries
                          .filter((entry) =>
                            sameId(entry.remediationId, remediationId) &&
                            [
                              'remediation_recommended',
                              'remediation_approved',
                              'remediation_executed',
                              'remediation_completed',
                              'remediation_failed',
                              'recovery_verified'
                            ].includes(entry.actionType)
                          );
                        const orderedRemediationAudit = [...remediationAuditRecords]
                          .sort((first, second) =>
                            new Date(first.timestamp).getTime() -
                            new Date(second.timestamp).getTime()
                          );
                        const remediationStatusSteps = orderedRemediationAudit
                          .reduce((statuses, entry) => {
                            [entry.beforeState?.status, entry.afterState?.status]
                              .filter(Boolean)
                              .forEach((status) => {
                                if (statuses[statuses.length - 1] !== status) {
                                  statuses.push(status);
                                }
                              });
                            return statuses;
                          }, []);
                        const executionAudit = remediationAuditRecords.find(
                          (entry) => entry.actionType === 'remediation_executed'
                        );
                        const incidentCreatedAudit = auditEntries.find((entry) =>
                          sameId(entry.incidentId, remediation.incidentId) &&
                          entry.actionType === 'incident_created'
                        );
                        const beforeIncidentStatus = beforeSnapshot?.incidentStatus ||
                          incidentCreatedAudit?.afterState?.status;
                        const afterIncidentStatus = remediationBundle.incident?.status ||
                          selectedIncident?.status;
                        const splitStatusIndex = remediationStatusSteps.findIndex(
                          (status) => status === 'executing'
                        );
                        const beforeRemediationSteps = splitStatusIndex >= 0
                          ? remediationStatusSteps.slice(0, splitStatusIndex)
                          : remediationStatusSteps.slice(0, 2);
                        const afterRemediationSteps = splitStatusIndex >= 0
                          ? remediationStatusSteps.slice(splitStatusIndex)
                          : [remediation.status];
                        const latestRemediationAudit = [...remediationAuditRecords]
                          .sort((first, second) =>
                            new Date(second.timestamp).getTime() -
                            new Date(first.timestamp).getTime()
                          )[0];
                        const formatState = (status) =>
                          status ? status.replaceAll('_', ' ').toUpperCase() : 'Not recorded';
                        const impactCardVisible = Boolean(
                          remediation.executedAt ||
                          remediation.executionResult?.simulated ||
                          recovery
                        );
                        return (
                          <>
                            <div className="remediation-summary">
                              <div><span>Recommended action</span><strong>{remediation.recommendedAction}</strong></div>
                              <div><span>Target service</span><strong>{formatServiceName(remediation.targetService)}</strong></div>
                              <div><span>Reason</span><strong>{remediation.reason}</strong></div>
                              <div><span>Confidence</span><strong>{(Number(remediation.confidence) * 100).toFixed(0)}%</strong></div>
                              <div><span>Status</span><strong className={`status-tag status-${remediation.status}`}>{remediation.status.replaceAll('_', ' ')}</strong></div>
                            </div>

                            <div className="remediation-actions">
                              {remediation.status === 'pending_approval' && (
                                <>
                                  <button
                                    className="run-button is-success"
                                    type="button"
                                    onClick={() => performRemediationAction('approve')}
                                    disabled={actionInProgress}
                                  >
                                    {remediationAction === 'approve' ? 'Approving…' : 'Approve Fix'}
                                  </button>
                                  <button
                                    className="remediation-secondary-button is-danger"
                                    type="button"
                                    onClick={() => performRemediationAction('reject')}
                                    disabled={actionInProgress}
                                  >
                                    {remediationAction === 'reject' ? 'Rejecting…' : 'Reject'}
                                  </button>
                                </>
                              )}
                              <button
                                className="run-button"
                                type="button"
                                onClick={() => performRemediationAction('execute')}
                                disabled={actionInProgress || remediation.status !== 'approved'}
                              >
                                {remediationAction === 'execute'
                                  ? 'Executing simulated action…'
                                  : 'Execute simulated action'}
                              </button>
                              {remediation.status !== 'approved' &&
                                !['completed', 'failed'].includes(remediation.status) && (
                                <span className="remediation-action-note">
                                  Execution is enabled only after operator approval.
                                </span>
                              )}
                            </div>

                            {impactCardVisible && (
                              <section className="post-remediation-impact" aria-labelledby="post-remediation-impact-heading">
                                <header className="post-remediation-impact-header">
                                  <div>
                                    <p className="eyebrow">PERSISTED VERIFICATION</p>
                                    <h4 id="post-remediation-impact-heading">Post-Remediation Impact &amp; Verification</h4>
                                  </div>
                                  <span className={`status-tag status-${remediation.status}`}>
                                    {recovery?.recovered ? 'Recovery verified' : formatState(remediation.status)}
                                  </span>
                                </header>

                                <div className="impact-summary-scroll">
                                  <table className="compact-table impact-summary-table">
                                    <thead>
                                      <tr>
                                        <th>What Changed</th>
                                        <th>Before Remedy</th>
                                        <th>After Remedy</th>
                                        <th>Where Else It Updates</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      <tr>
                                        <th scope="row">Incident Status</th>
                                        <td>{formatState(beforeIncidentStatus)}</td>
                                        <td>{formatState(afterIncidentStatus)}</td>
                                        <td>Overview KPIs &amp; Incidents queue</td>
                                      </tr>
                                      <tr>
                                        <th scope="row">Remediation State</th>
                                        <td>
                                          {beforeRemediationSteps.length > 0
                                            ? beforeRemediationSteps.map(formatState).join(' → ')
                                            : formatState(beforeSnapshot?.remediationStatus || executionAudit?.beforeState?.status)}
                                        </td>
                                        <td>
                                          {afterRemediationSteps.map(formatState).join(' → ')}
                                        </td>
                                        <td>Remediation &amp; Audit</td>
                                      </tr>
                                      <tr>
                                        <th scope="row">
                                          Target Metric ({formatServiceName(remediation.targetService)} · {remediation.targetMetric})
                                        </th>
                                        <td>
                                          {preActionValue != null &&
                                          preActionValue !== '' &&
                                          Number.isFinite(Number(preActionValue))
                                            ? <>
                                                <strong>
                                                  {peakAnomalousSample ? 'Peak flagged reading: ' : 'Recorded pre-action reading: '}
                                                  {formatMetricValue(remediation.targetMetric, preActionValue)}
                                                </strong>
                                                <small>
                                                  {preActionSample?.timestamp
                                                    ? formatTimestampWithSeconds(preActionSample.timestamp)
                                                    : recovery?.preActionTimestamp
                                                      ? formatTimestampWithSeconds(recovery.preActionTimestamp)
                                                      : 'Timestamp not available'}
                                                </small>
                                                {peakAnomalousSample &&
                                                  Number.isFinite(Number(recovery?.preActionValue)) &&
                                                  Number(recovery.preActionValue) !== Number(preActionValue) && (
                                                  <small>
                                                    Verification baseline: {formatMetricValue(remediation.targetMetric, recovery.preActionValue)}
                                                  </small>
                                                )}
                                              </>
                                            : 'Pre-remediation reading not available'}
                                        </td>
                                        <td>
                                          {postActionValue != null &&
                                          postActionValue !== '' &&
                                          Number.isFinite(Number(postActionValue))
                                            ? <>
                                                <strong>{formatMetricValue(remediation.targetMetric, postActionValue)}</strong>
                                                <small>
                                                  {formatMetricDifference(remediation.targetMetric, preActionValue, postActionValue)}
                                                </small>
                                                <small>
                                                  {recovery?.allowedLimit != null &&
                                                    Number.isFinite(Number(recovery.allowedLimit))
                                                    ? `Recovery profile limit: ${formatMetricValue(remediation.targetMetric, recovery.allowedLimit)}`
                                                    : 'Recovery profile limit not available'}
                                                  {' · '}{recovery?.recovered ? 'verified' : 'not verified'}
                                                </small>
                                                <small>
                                                  {recoveryTelemetrySample?.timestamp
                                                    ? formatTimestampWithSeconds(recoveryTelemetrySample.timestamp)
                                                    : recovery?.postActionTimestamp
                                                      ? formatTimestampWithSeconds(recovery.postActionTimestamp)
                                                      : 'Timestamp not available'}
                                                </small>
                                              </>
                                            : 'Post-recovery reading not available'}
                                        </td>
                                        <td>Telemetry &amp; Forecast chart</td>
                                      </tr>
                                      <tr>
                                        <th scope="row">Detector Flag</th>
                                        <td>
                                          {beforeDetectorOutcome
                                            ? beforeDetectorOutcome.flagged
                                              ? `Flagged anomaly (${beforeDetectorOutcome.severity || 'severity unavailable'})`
                                              : 'Not flagged'
                                            : 'No detector result recorded for the pre-action sample'}
                                          <small>{detectorName ? formatDetectorName(detectorName) : 'Detector unavailable'}</small>
                                        </td>
                                        <td>
                                          {afterDetectorOutcome
                                            ? afterDetectorOutcome.flagged
                                              ? `Flagged anomaly (${afterDetectorOutcome.severity || 'severity unavailable'})`
                                              : 'Not flagged'
                                            : 'Not re-evaluated; no detector result was persisted for the recovery sample'}
                                        </td>
                                        <td>Telemetry samples table</td>
                                      </tr>
                                      <tr>
                                        <th scope="row">Audit Trail</th>
                                        <td>
                                          {remediation.auditEntries?.length
                                            ? 'Recommendation and approval actions recorded'
                                            : 'Prior lifecycle records not available'}
                                        </td>
                                        <td>
                                          {loadingAudit
                                            ? 'Refreshing related audit entries…'
                                            : `${remediationAuditRecords.length} related entries`}
                                          {latestRemediationAudit && (
                                            <small>
                                              Latest: {formatAuditAction(latestRemediationAudit.actionType)} · {formatAuditTimestamp(latestRemediationAudit.timestamp)}
                                            </small>
                                          )}
                                          {!loadingAudit && remediationAuditRecords.length === 0 && requestErrors.audit && (
                                            <small>Related audit records could not be loaded.</small>
                                          )}
                                          {!loadingAudit && remediationAuditRecords.length === 0 && !requestErrors.audit && (
                                            <small>No related audit records returned.</small>
                                          )}
                                        </td>
                                        <td>Related audit list &amp; Audit tab</td>
                                      </tr>
                                    </tbody>
                                  </table>
                                </div>

                                <p className="post-remediation-impact-note">
                                  Simulated recovery profile applied; no real infrastructure was modified.
                                </p>

                                <div className="post-remediation-jumps">
                                  <button
                                    className="remediation-secondary-button"
                                    type="button"
                                    onClick={() => {
                                      const runId = remediation.runId;
                                      setTelemetryJumpTarget({
                                        runId,
                                        service: remediation.targetService,
                                        metric: remediation.targetMetric
                                      });
                                      if (sameId(selectedRunId, runId)) {
                                        if (!sameId(runDetailId, runId)) {
                                          setRunDetailRefresh((current) => current + 1);
                                        }
                                      } else {
                                        selectRun(runId, selectedIncident?.scenarioId);
                                      }
                                      setActiveView('telemetry');
                                    }}
                                    disabled={!remediation.runId}
                                  >
                                    View recovery in Telemetry →
                                  </button>
                                  <button
                                    className="remediation-secondary-button"
                                    type="button"
                                    onClick={() => {
                                      setSelectedIncidentId(String(remediation.incidentId));
                                      setActiveView('incidents');
                                    }}
                                  >
                                    {recovery?.recovered
                                      ? 'View Resolved Incident →'
                                      : 'View Incident →'}
                                  </button>
                                  <button
                                    className="remediation-secondary-button"
                                    type="button"
                                    onClick={() => {
                                      setAuditFocusIncidentId(String(remediation.incidentId));
                                      setAuditActionFilter('');
                                      setAuditFrom('');
                                      setAuditTo('');
                                      setAuditOffset(0);
                                      setActiveView('audit');
                                    }}
                                  >
                                    View Audit Entries →
                                  </button>
                                </div>
                              </section>
                            )}

                          </>
                        );
                      })()}
                    </section>

                    <section className="detail-section audit-history-section" hidden={activeView !== 'remediation'} aria-labelledby="audit-history-heading">
                      <div className="section-heading">
                        <p className="eyebrow">IMMUTABLE OPERATIONAL RECORD</p>
                        <h3 id="audit-history-heading">Related remediation audit entries</h3>
                        <p>Audit entries are generated by system operations and cannot be created or edited from this dashboard.</p>
                      </div>
                      <div className="audit-filters">
                        <label className="field-label">
                          Action type
                          <select
                            value={auditActionFilter}
                            onChange={(event) => {
                              setAuditActionFilter(event.target.value);
                              setAuditOffset(0);
                            }}
                          >
                            <option value="">All actions</option>
                            <option value="scenario_run_created">Scenario run created</option>
                            <option value="scenario_run_completed">Scenario run completed</option>
                            <option value="scenario_run_failed">Scenario run failed</option>
                            <option value="incident_created">Incident created</option>
                            <option value="rca_ranking_generated">RCA ranking generated</option>
                            <option value="remediation_recommended">Remediation recommended</option>
                            <option value="remediation_approved">Remediation approved</option>
                            <option value="remediation_rejected">Remediation rejected</option>
                            <option value="remediation_executed">Remediation executed</option>
                            <option value="remediation_completed">Remediation completed</option>
                            <option value="remediation_failed">Remediation failed</option>
                            <option value="recovery_verified">Recovery verified</option>
                          </select>
                        </label>
                        <label className="field-label">
                          From
                          <input
                            type="datetime-local"
                            value={auditFrom}
                            onChange={(event) => {
                              setAuditFrom(event.target.value);
                              setAuditOffset(0);
                            }}
                          />
                        </label>
                        <label className="field-label">
                          To
                          <input
                            type="datetime-local"
                            value={auditTo}
                            onChange={(event) => {
                              setAuditTo(event.target.value);
                              setAuditOffset(0);
                            }}
                          />
                        </label>
                      </div>
                      {loadingAudit && <p className="empty-inline" role="status">Loading audit history…</p>}
                      {renderRequestError('audit', 'Audit history')}
                      {!loadingAudit && !requestErrors.audit && auditEntries.length === 0 && (
                        <p className="empty-inline">
                          {activeView === 'remediation'
                            ? 'No audit events are linked to this incident yet.'
                            : 'No audit events match the current filters.'}
                        </p>
                      )}
                      {!requestErrors.audit && auditEntries.length > 0 && (
                        <>
                          <ol className="audit-entry-list">
                            {auditEntries.map((entry) => {
                              const beforeStatus = entry.beforeState?.status;
                              const afterStatus = entry.afterState?.status;
                              return (
                                <li key={entry.auditId} className="audit-entry">
                                  <div className="audit-entry-heading">
                                    <strong>{formatAuditAction(entry.actionType)}</strong>
                                    <time dateTime={entry.timestamp}>{formatAuditTimestamp(entry.timestamp)}</time>
                                  </div>
                                  <dl>
                                    <div><dt>Actor</dt><dd>{entry.actor}</dd></div>
                                    <div>
                                      <dt>Entity</dt>
                                      <dd>
                                        {entry.entityType} · <span className="id-tag" title={String(entry.entityId)}>
                                          {formatShortId(entry.entityId)}
                                        </span>
                                      </dd>
                                    </div>
                                    <div><dt>Status change</dt><dd>
                                      {beforeStatus || afterStatus
                                        ? `${beforeStatus || '—'} → ${afterStatus || '—'}`
                                        : entry.afterState?.recovered === undefined
                                          ? '—'
                                          : `Recovery ${entry.afterState.recovered ? 'verified' : 'not verified'}`}
                                    </dd></div>
                                    <div className="audit-entry-reason"><dt>Reason</dt><dd>{entry.reason || 'Not supplied'}</dd></div>
                                  </dl>
                                </li>
                              );
                            })}
                          </ol>
                          <div className="audit-pagination" aria-label="Audit history pagination">
                            <button
                              className="remediation-secondary-button"
                              type="button"
                              onClick={() => setAuditOffset((current) => Math.max(0, current - 50))}
                              disabled={loadingAudit || auditOffset === 0}
                            >
                              Previous
                            </button>
                            <span>Entries {auditOffset + 1}–{auditOffset + auditEntries.length}</span>
                            <button
                              className="remediation-secondary-button"
                              type="button"
                              onClick={() => setAuditOffset((current) => current + 50)}
                              disabled={loadingAudit || !auditHasMore}
                            >
                              Next
                            </button>
                          </div>
                        </>
                      )}
                    </section>

                    <section className="detail-section ranking-section" hidden={activeView !== 'rca' || rcaTab !== 'single'} aria-labelledby="ranking-heading">
                      <div className="section-heading">
                        <p className="eyebrow">DEPENDENCY-AWARE RCA</p>
                        <h3 id="ranking-heading">Ranked candidates</h3>
                        <p className="hypothesis-note">A ranking is a hypothesis from available evidence, not a confirmed root cause.</p>
                        <p className="hypothesis-note">Dependency-aware formula: 0.25 x severity + 0.25 x timing + 0.30 x dependency - 0.40 x upstream penalty. Full-RCA: 0.20 x severity + 0.20 x timing + 0.25 x dependency + 0.20 x propagation consistency + 0.15 x correlated evidence - 0.40 x upstream penalty.</p>
                      </div>
                      {orderedRanking.length === 0 ? (
                        <p className="empty-inline">RCA ranking unavailable for this incident.</p>
                      ) : (
                        <ol className="ranking-list">
                          {orderedRanking.map((candidate) => (
                            <li className={Number(candidate.rank) === 1 ? 'ranking-candidate is-leading' : 'ranking-candidate'} key={`${candidate.rank}-${candidate.service}`}>
                              <span className="candidate-rank">#{candidate.rank}</span>
                              <span className="candidate-service">
                                <strong>{formatServiceName(candidate.service)}</strong>
                                {Number(candidate.rank) === 1 && <span className="leading-label">Leading candidate</span>}
                                <small>{candidate.service}</small>
                              </span>
                              <span className="candidate-score"><small>Final score</small><strong>{candidate.finalScore ?? candidate.score ?? 'Not available'}</strong></span>
                              <span className="candidate-components">
                                <span>Severity <b>{candidate.severityScore ?? '—'}</b></span>
                                <span>Timing <b>{candidate.timingScore ?? '—'}</b></span>
                                <span>Dependency <b>{candidate.dependencyScore ?? '—'}</b></span>
                                {candidate.propagationConsistencyScore != null && <span>Propagation <b>{candidate.propagationConsistencyScore}</b></span>}
                                {candidate.correlatedEvidenceScore != null && <span>Evidence <b>{candidate.correlatedEvidenceScore}</b></span>}
                                {candidate.upstreamPenalty != null && <span>Upstream penalty <b>{candidate.upstreamPenalty}</b></span>}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>

                    <details className="evaluation-metadata" hidden={activeView !== 'rca' || rcaTab !== 'single'}>
                      <summary>Evaluation metadata</summary>
                      <dl>
                        <div><dt>Ground-truth root cause</dt><dd>{selectedIncident.groundTruthRootCause || selectedIncident.evaluation?.groundTruthRootCause || 'Not available'}</dd></div>
                        <div><dt>Scenario</dt><dd>{selectedIncident.scenarioId || selectedIncident.evaluation?.scenarioId || 'Not available'}</dd></div>
                      </dl>
                    </details>
                  </>
                )}
                {selectedIncident && ['incidents', 'rca', 'remediation'].includes(activeView) && (
                  <div className="incident-sticky-actions" aria-label="Incident actions">
                    <button
                      type="button"
                      className="sticky-queue-button"
                      onClick={() => setActiveView('incidents')}
                    >
                      <span aria-hidden="true">←</span> Back to Queue
                    </button>
                    <div className="incident-sticky-actions-group">
                      {activeView !== 'rca' && activeView !== 'incidents' && (
                        <button
                          type="button"
                          className="hero-cta hero-cta-primary"
                          onClick={() => {
                            setRcaTab('single');
                            setActiveView('rca');
                          }}
                        >
                          Compare RCA <span aria-hidden="true">→</span>
                        </button>
                      )}
                      {activeView !== 'remediation' && activeView !== 'rca' && (
                        <button
                          type="button"
                          className="hero-cta hero-cta-secondary"
                          onClick={() => setActiveView('remediation')}
                        >
                          Remediate <span aria-hidden="true">→</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            </section>

            {activeView === 'audit' && (
              <section className="audit-page-panel audit-history-section" aria-labelledby="audit-page-heading">
                <div className="section-heading">
                  <p className="eyebrow">IMMUTABLE OPERATIONAL RECORD</p>
                  <h2 id="audit-page-heading">Audit history</h2>
                  <p>Entries are system-generated and cannot be edited from this dashboard.</p>
                </div>
                {auditFocusIncidentId && (
                  <div className="audit-focus-notice">
                    <span>
                      Showing records linked to incident {formatShortId(auditFocusIncidentId)}
                    </span>
                    <button
                      className="remediation-secondary-button"
                      type="button"
                      onClick={() => setAuditFocusIncidentId(null)}
                    >
                      Clear incident focus
                    </button>
                  </div>
                )}
                <div className="audit-filters">
                  <label className="field-label">
                    Action type
                    <select
                      value={auditActionFilter}
                      onChange={(event) => {
                        setAuditActionFilter(event.target.value);
                        setAuditOffset(0);
                      }}
                    >
                      <option value="">All actions</option>
                      <option value="scenario_run_created">Scenario run created</option>
                      <option value="scenario_run_completed">Scenario run completed</option>
                      <option value="scenario_run_failed">Scenario run failed</option>
                      <option value="incident_created">Incident created</option>
                      <option value="rca_ranking_generated">RCA ranking generated</option>
                      <option value="remediation_recommended">Remediation recommended</option>
                      <option value="remediation_approved">Remediation approved</option>
                      <option value="remediation_rejected">Remediation rejected</option>
                      <option value="remediation_executed">Remediation executed</option>
                      <option value="remediation_completed">Remediation completed</option>
                      <option value="remediation_failed">Remediation failed</option>
                      <option value="recovery_verified">Recovery verified</option>
                    </select>
                  </label>
                  <label className="field-label">
                    From
                    <input
                      type="datetime-local"
                      value={auditFrom}
                      onChange={(event) => {
                        setAuditFrom(event.target.value);
                        setAuditOffset(0);
                      }}
                    />
                  </label>
                  <label className="field-label">
                    To
                    <input
                      type="datetime-local"
                      value={auditTo}
                      onChange={(event) => {
                        setAuditTo(event.target.value);
                        setAuditOffset(0);
                      }}
                    />
                  </label>
                </div>
                {loadingAudit && <p className="empty-inline" role="status">Loading audit history…</p>}
                {renderRequestError('audit', 'Audit history')}
                {!loadingAudit && !requestErrors.audit && auditEntries.length === 0 && (
                  <p className="empty-inline">No audit entries match the current filters.</p>
                )}
                {!requestErrors.audit && auditEntries.length > 0 && (
                  <>
                    <ol className="audit-entry-list">
                      {auditEntries.map((entry) => {
                        const beforeStatus = entry.beforeState?.status;
                        const afterStatus = entry.afterState?.status;
                        return (
                          <li key={entry.auditId} className="audit-entry">
                            <div className="audit-entry-heading">
                              <strong>{formatAuditAction(entry.actionType)}</strong>
                              <time dateTime={entry.timestamp}>{formatAuditTimestamp(entry.timestamp)}</time>
                            </div>
                            <dl>
                              <div><dt>Actor</dt><dd>{entry.actor}</dd></div>
                              <div>
                                <dt>Entity</dt>
                                <dd>
                                  {entry.entityType} · <span className="id-tag" title={String(entry.entityId)}>
                                    {formatShortId(entry.entityId)}
                                  </span>
                                </dd>
                              </div>
                              <div><dt>Status change</dt><dd>
                                {beforeStatus || afterStatus
                                  ? `${beforeStatus || '—'} → ${afterStatus || '—'}`
                                  : entry.afterState?.recovered === undefined
                                    ? '—'
                                    : `Recovery ${entry.afterState.recovered ? 'verified' : 'not verified'}`}
                              </dd></div>
                              <div className="audit-entry-reason"><dt>Reason</dt><dd>{entry.reason || 'Not supplied'}</dd></div>
                            </dl>
                          </li>
                        );
                      })}
                    </ol>
                    <div className="audit-pagination" aria-label="Audit history pagination">
                      <button
                        className="remediation-secondary-button"
                        type="button"
                        onClick={() => setAuditOffset((current) => Math.max(0, current - 50))}
                        disabled={loadingAudit || auditOffset === 0}
                      >
                        Previous
                      </button>
                      <span>Entries {auditOffset + 1}–{auditOffset + auditEntries.length}</span>
                      <button
                        className="remediation-secondary-button"
                        type="button"
                        onClick={() => setAuditOffset((current) => current + 50)}
                        disabled={loadingAudit || !auditHasMore}
                      >
                        Next
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}

            {selectedIncident && (
              <section className="evaluation-section" hidden={activeView !== 'rca' || rcaTab !== 'single'} aria-labelledby="evaluation-heading">
                <div className="panel-title-row">
                  <div><p className="eyebrow">EVALUATION · SEPARATE FROM INCIDENT PREDICTION</p><h2 id="evaluation-heading">Run comparison</h2></div>
                  {latestRunBelongsToIncident && <span className="detector-chip">{formatDetectorName(latestRun.selectedDetector)}</span>}
                </div>
                <p className="detector-method-note">Detector labels and scores describe telemetry anomalies; dependency-aware RCA ranking is a separate hypothesis shown above.</p>
                {!latestRunBelongsToIncident ? (
                  <p className="empty-inline">Detector comparison is available after a scenario run is selected.</p>
                ) : (
                  <>
                    {evaluationResults.length > 0 && (
                      <div className="evaluation-methods">
                        {evaluationResults.map((evaluation) => (
                          <article className="evaluation-method" key={evaluation.method}>
                            <h3>{formatMethodName(evaluation.method)}</h3>
                            <p>Predicted: {formatServiceName(evaluation.predictedRootCause)}</p>
                            <dl>
                              <div><dt>Top 1</dt><dd>{evaluation.top1Correct == null ? '—' : evaluation.top1Correct ? 'Yes' : 'No'}</dd></div>
                              <div><dt>Ground-truth rank</dt><dd>{evaluation.rank ?? '—'}</dd></div>
                              <div><dt>Reciprocal rank</dt><dd>{evaluation.reciprocalRank ?? '—'}</dd></div>
                              <div><dt>Top 3</dt><dd>{evaluation.top3Correct == null ? '—' : evaluation.top3Correct ? 'Yes' : 'No'}</dd></div>
                            </dl>
                          </article>
                        ))}
                      </div>
                    )}

                    <div className="detector-evaluation">
                      <div><span>Threshold anomalies</span><strong>{thresholdAnomalyCount}</strong></div>
                      <div><span>Z-score anomalies</span><strong>{zScoreAnomalyCount}</strong></div>
                      <div><span>Isolation Forest anomalies</span><strong>{isolationForestAnomalyCount}</strong></div>
                      <div><span>Baseline samples</span><strong>{latestRun.normalTelemetry?.length ?? '—'}</strong></div>
                    </div>

                    {isolationForestWarnings.length > 0 && (
                      <p className="detector-warning" role="status">
                        Isolation Forest used threshold fallback for some telemetry because training data was insufficient: {isolationForestWarnings.join(' ')}
                      </p>
                    )}

                    {thresholdTelemetry.length > 0 ? (
                      <div className="table-scroll">
                        <table className="compact-table">
                          <thead><tr><th>Service</th><th>Metric</th><th>Threshold</th><th>Z-score</th><th>Isolation Forest</th><th>IF score</th></tr></thead>
                          <tbody>
                            {thresholdTelemetry.map((item, index) => {
                              const thresholdItem = thresholdById.get(String(item.id));
                              const zScoreItem = zScoreById.get(String(item.id));
                              const isolationForestItem = isolationForestById.get(String(item.id));
                              return (
                                <tr key={item.id ?? `${item.service}-${index}`}>
                                  <td>{formatServiceName(item.service)}</td>
                                  <td>{item.metric_name ?? '—'}</td>
                                  <td>{thresholdItem?.detectedSeverity ?? '—'}</td>
                                  <td>{zScoreItem?.zScoreSeverity ?? '—'} ({zScoreItem?.zScore ?? '—'})</td>
                                  <td>{isolationForestItem
                                    ? `${isolationForestItem.isolationForestAnomaly ? 'Anomaly' : 'Normal'} · ${isolationForestItem.isolationForestSeverity}`
                                    : 'Unavailable'}</td>
                                  <td>{isolationForestItem?.isolationForestScore ?? '—'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="empty-inline">No detector telemetry is available for this run.</p>
                    )}
                  </>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;