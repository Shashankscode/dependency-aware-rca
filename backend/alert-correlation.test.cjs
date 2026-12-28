const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { calculateDependencyAwareRca, calculateFullRca } = require('./rca');
const { scenarios } = require('./scenarios');
const { components } = require('./topology');

process.env.ALERT_DEDUPLICATION_WINDOW_MS = '60000';
process.env.ALERT_CORRELATION_WINDOW_MS = '60000';

const app = require('./server');

let server;
let baseUrl;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function resetData() {
  const response = await fetch(`${baseUrl}/reset`, { method: 'DELETE' });
  assert.equal(response.status, 200);
}

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`);
  assert.equal(response.status, 200);
  return response.json();
}

async function postJson(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  assert.equal(response.status, 201);
  return response.json();
}

async function waitForEvaluation(evaluationId) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const response = await fetch(`${baseUrl}/evaluation/runs/${evaluationId}`);
    assert.equal(response.status, 200);
    const batch = await response.json();
    if (batch.status === 'completed' || batch.status === 'failed') {
      return batch;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  throw new Error('Evaluation batch did not finish in time');
}

test('duplicate telemetry increments its alert occurrence and retains evidence', async () => {
  await resetData();

  await postJson('/telemetry', {
    service: 'api-gateway',
    metric_name: 'cpu_usage',
    metric_value: 94,
    log_message: 'first CPU sample'
  });
  await postJson('/telemetry', {
    service: 'api-gateway',
    metric_name: 'cpu_usage',
    metric_value: 97,
    log_message: 'second CPU sample'
  });

  const alerts = await getJson('/alerts');
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].occurrenceCount, 2);
  assert.equal(alerts[0].evidence.length, 2);
  assert.equal(alerts[0].evidence[0].evidence.logMessage, 'first CPU sample');
  assert.equal(alerts[0].evidence[1].metricValue, 97);
  assert.ok(alerts[0].firstSeen);
  assert.ok(alerts[0].lastSeen);

  const [incident] = await getJson('/incidents');
  assert.equal(incident.rawAlertCount, 2);
  assert.equal(incident.groupedAlertCount, 1);
  assert.equal(incident.duplicateSuppressedCount, 1);
  assert.deepEqual(incident.correlatedServices, ['api-gateway']);
  assert.equal(incident.alertEvidence.length, 2);
});

test('correlation settings control dependency grouping and alert caps without dropping evidence', async () => {
  await resetData();
  const originalSettings = await getJson('/correlation/settings');
  assert.deepEqual(Object.keys(originalSettings).sort(), [
    'deduplicationWindowSeconds',
    'dependencyPathsInfluenceGrouping',
    'incidentWindowSeconds',
    'maxAlertsPerIncident'
  ]);
  const invalidSettings = await fetch(`${baseUrl}/correlation/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ maxAlertsPerIncident: 0 })
  });
  assert.equal(invalidSettings.status, 400);

  const configuredSettings = {
    incidentWindowSeconds: 60,
    maxAlertsPerIncident: 2,
    deduplicationWindowSeconds: 60,
    dependencyPathsInfluenceGrouping: true
  };
  const update = await fetch(`${baseUrl}/correlation/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(configuredSettings)
  });
  assert.equal(update.status, 200);
  assert.deepEqual(await update.json(), configuredSettings);

  await postJson('/telemetry', {
    service: 'database-service', metric_name: 'latency_ms', metric_value: 700
  });
  await postJson('/telemetry', {
    service: 'order-service', metric_name: 'latency_ms', metric_value: 710
  });
  await postJson('/telemetry', {
    service: 'database-service', metric_name: 'latency_ms', metric_value: 720
  });

  let incidents = await getJson('/incidents');
  let alerts = await getJson('/alerts');
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].rawAlertCount, 3);
  assert.equal(incidents[0].groupedAlertCount, 2);
  assert.equal(incidents[0].duplicateSuppressedCount, 1);
  assert.equal(incidents[0].correlationWindowSeconds, 60);
  assert.deepEqual(incidents[0].correlatedServices.sort(), ['database-service', 'order-service']);
  assert.equal(incidents[0].alertEvidence.length, 3);
  assert.equal(alerts.length, 2);
  assert.equal(alerts.find((alert) => alert.service === 'database-service').evidence.length, 2);

  await postJson('/telemetry', {
    service: 'api-gateway', metric_name: 'latency_ms', metric_value: 730
  });
  incidents = await getJson('/incidents');
  assert.equal(incidents.length, 2, 'the alert cap should start another incident without dropping the alert');
  assert.ok(incidents.some((incident) => incident.alertEvidence.some(
    (record) => record.evidence.service === 'api-gateway'
  )));

  await resetData();
  await fetch(`${baseUrl}/correlation/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...configuredSettings,
      dependencyPathsInfluenceGrouping: false
    })
  });
  await postJson('/telemetry', {
    service: 'network-link', metric_name: 'packet_loss', metric_value: 10
  });
  await postJson('/telemetry', {
    service: 'api-gateway', metric_name: 'latency_ms', metric_value: 700
  });
  incidents = await getJson('/incidents');
  assert.equal(incidents.length, 2, 'disabling dependency grouping should keep different services separate');

  const restore = await fetch(`${baseUrl}/correlation/settings`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(originalSettings)
  });
  assert.equal(restore.status, 200);
});

test('full RCA scores propagation and distinct linked alert evidence', () => {
  const telemetry = [
    { service: 'database-service', timestamp: '2026-10-14T10:00:00.000Z', metric_value: 90, detectedSeverityScore: 0.9 },
    { service: 'order-service', timestamp: '2026-10-14T10:00:01.000Z', metric_value: 70, detectedSeverityScore: 0.5 },
    { service: 'api-gateway', timestamp: '2026-10-14T10:00:02.000Z', metric_value: 50, detectedSeverityScore: 0.3 },
    { service: 'payment-service', timestamp: '2026-10-14T10:00:03.000Z', metric_value: 60, detectedSeverityScore: 0.6 }
  ];
  const incident = {
    alertIds: [11, 12, 13, 14],
    alertEvidence: [
      { alertId: 11, evidence: { service: 'database-service' } },
      { alertId: 11, evidence: { service: 'database-service' } },
      { alertId: 12, evidence: { service: 'database-service' } },
      { alertId: 13, evidence: { service: 'order-service' } },
      { alertId: 14, evidence: {} }
    ]
  };

  const result = calculateFullRca(telemetry, incident);
  const database = result.ranking.find((item) => item.service === 'database-service');
  const order = result.ranking.find((item) => item.service === 'order-service');
  const payment = result.ranking.find((item) => item.service === 'payment-service');

  assert.equal(result.method, 'full-rca');
  assert.ok(result.ranking.every((item) =>
    Number.isInteger(item.rank) &&
    Number.isFinite(item.severityScore) &&
    Number.isFinite(item.timingScore) &&
    Number.isFinite(item.dependencyScore) &&
    Number.isFinite(item.propagationConsistencyScore) &&
    Number.isFinite(item.correlatedEvidenceScore) &&
    Number.isFinite(item.upstreamPenalty) &&
    Number.isFinite(item.score)
  ));
  assert.equal(database.dependencyScore, 0.5);
  assert.equal(database.propagationConsistencyScore, 1);
  assert.equal(database.correlatedAlertCount, 2);
  assert.equal(database.correlatedEvidenceScore, 1);
  assert.equal(database.upstreamPenalty, 0);
  assert.ok(Math.abs(database.score - 0.855) < 1e-12);
  assert.equal(order.correlatedEvidenceScore, 0.5);
  assert.equal(payment.propagationConsistencyScore, 0);
});
test('related scenario alerts share one incident with linked alert evidence', async () => {
  await resetData();

  const run = await postJson('/scenarios/DATABASE_HIDDEN_CASCADE_001/run', {
    detector: 'threshold',
    seed: 1,
    startedAt: '2026-10-04T09:00:00.000Z'
  });
  const alerts = await getJson('/alerts');
  const incident = run.incident;
  const linkedAlerts = alerts.filter((alert) =>
    incident.alertIds.includes(alert.id)
  );

  assert.ok(linkedAlerts.some((alert) => alert.service === 'database-service'));
  assert.ok(linkedAlerts.some((alert) => alert.service === 'order-service'));
  assert.equal(new Set(linkedAlerts.map((alert) => alert.incidentId)).size, 1);
  assert.equal(run.alertCorrelationMetrics.rawAlertCount, run.rcaTelemetry.length);
  assert.equal(
    run.alertCorrelationMetrics.groupedIncidentCount,
    new Set(linkedAlerts.map((alert) => String(alert.incidentId))).size
  );
  assert.equal(
    run.alertCorrelationMetrics.alertReductionRatio,
    Number((1 - run.alertCorrelationMetrics.groupedIncidentCount /
      run.alertCorrelationMetrics.rawAlertCount).toFixed(4))
  );
  assert.equal(incident.alertEvidence.length, linkedAlerts.length);
  assert.equal(incident.groundTruthRootCause, 'database-service');
  assert.ok(incident.alertEvidence.some((record) =>
    record.evidence.service === incident.groundTruthRootCause
  ));
  assert.equal(incident.groupedAlertCount, incident.alertIds.length);
  assert.ok(incident.rawAlertCount >= incident.groupedAlertCount);
  assert.ok(incident.duplicateSuppressedCount >= 0);
  assert.equal(incident.correlationWindowSeconds, 60);
  assert.ok(incident.correlatedServices.includes('database-service'));
  assert.ok(new Date(incident.latestAlertAt) >= new Date(incident.startedAt));
  assert.equal(
    incident.rootCause,
    incident.rca.dependencyAware.predictedRootCause
  );
  assert.ok(run.rcaTelemetry.every((item) =>
    !Object.hasOwn(item, 'groundTruthRootCause') &&
    !Object.hasOwn(item, 'isInjectedFault')
  ));
});

test('every defined scenario persists correlated alerts and returns RCA results', async (t) => {
  const detectors = ['threshold', 'z-score', 'isolation-forest'];
  assert.equal(scenarios.length, 12);
  assert.equal(detectors.length, 3);
  assert.deepEqual(
    [...new Set(scenarios.map((scenario) => scenario.rootCause))].sort(),
    components.map((component) => component.id).sort()
  );

  for (const [scenarioIndex, scenario] of scenarios.entries()) {
    for (const [detectorIndex, detector] of detectors.entries()) {
      await t.test(`${scenario.id} / ${detector}`, async (scenarioTest) => {
        await resetData();

        const run = await postJson(`/scenarios/${scenario.id}/run`, {
          detector,
          seed: scenarioIndex * detectors.length + detectorIndex + 1,
          startedAt: new Date(
            Date.UTC(2026, 9, 5, scenarioIndex)
          ).toISOString()
        });
        const alerts = await getJson('/alerts');
        const incidents = await getJson('/incidents');
        const runAlerts = alerts.filter((alert) =>
          alert.evidence.some((evidence) => evidence.runId === run.runId)
        );
        const runIncidents = incidents.filter((incident) =>
          incident.alertEvidence?.some(
            (record) => record.evidence.runId === run.runId
          )
        );

        assert.ok(run.runId);
        assert.equal(run.selectedDetector, detector);
        assert.ok(run.rcaTelemetry.length > 0, 'scenario should detect anomalies');
        assert.ok(run.isolationForestTelemetry.length > 0);
        assert.ok(run.isolationForestTelemetry.every((item) =>
          typeof item.isolationForestAnomaly === 'boolean' &&
          Number.isFinite(item.isolationForestScore) &&
          typeof item.isolationForestSeverity === 'string'
        ));
        assert.ok(Array.isArray(run.isolationForestWarnings));
        assert.equal(run.detectorEvaluation.detector, detector);
        assert.ok(runAlerts.length > 0, 'scenario anomalies should create alerts');
        assert.ok(runIncidents.length > 0, 'scenario alerts should create an incident');
        assert.ok(runIncidents.some((incident) =>
          incident.id === run.incident.id
        ));

        for (const anomaly of run.rcaTelemetry.filter((item) => !item.isDependencyCandidate)) {
          assert.ok(
            runAlerts.some((alert) =>
              alert.evidence.some((evidence) => evidence.id === anomaly.id)
            ),
            `anomaly ${anomaly.id} should remain in persisted alert evidence`
          );
        }

        for (const alert of runAlerts) {
          const runEvidence = alert.evidence.filter(
            (evidence) => evidence.runId === run.runId
          );
          const linkedIncident = runIncidents.find((incident) =>
            incident.alertIds.includes(alert.id)
          );
          assert.ok(linkedIncident, `alert ${alert.id} should link to an incident`);
          assert.equal(alert.incidentId, linkedIncident.id);
          assert.equal(alert.occurrenceCount, runEvidence.length);
        }

        assert.equal(run.incident.runId, run.runId);
        assert.equal(run.incident.scenarioId, scenario.id);
        assert.equal(run.incident.selectedDetector, detector);
        assert.ok(run.incident.rca.fullRca.ranking.length > 0);
        assert.ok(run.incident.rca.fullRca.ranking.every((candidate) =>
          Number.isInteger(candidate.rank) &&
          Number.isFinite(candidate.severityScore) &&
          Number.isFinite(candidate.timingScore) &&
          Number.isFinite(candidate.dependencyScore) &&
          Number.isFinite(candidate.propagationConsistencyScore) &&
          Number.isFinite(candidate.correlatedEvidenceScore) &&
          Number.isFinite(candidate.upstreamPenalty) &&
          Number.isFinite(candidate.score)
        ));
        assert.ok(run.evaluation.some((item) => item.method === 'full-rca'));
        assert.ok(run.incident.rca.baseline.ranking);
        assert.ok(run.incident.rca.timingAware.ranking);
        assert.equal(
          run.incident.rca.dependencyAware.method,
          'severity-timing-dependency'
        );
        assert.ok(Array.isArray(run.incident.rca.dependencyAware.ranking));
        assert.ok(run.incident.candidateScoreBreakdown);
        assert.ok(run.evaluation);
        assert.ok(run.detectorEvaluation);
        assert.ok(run.rcaTelemetry.every((item) =>
          !Object.hasOwn(item, 'groundTruthRootCause') &&
          !Object.hasOwn(item, 'isInjectedFault')
        ));

        const filteredTelemetry = await getJson(
          `/telemetry?runId=${run.runId}&detector=${detector}&limit=5000`
        );
        assert.ok(filteredTelemetry.length > 0);
        assert.ok(filteredTelemetry.every((item) =>
          item.runId === run.runId && item.selectedDetector === detector
        ));

        const predictedRanking = calculateDependencyAwareRca(
          run.rcaTelemetry
        );
        const oracleTaggedRanking = calculateDependencyAwareRca(
          run.rcaTelemetry.map((item) => ({
            ...item,
            groundTruthRootCause: scenario.rootCause,
            isInjectedFault: item.service === scenario.rootCause
          }))
        );

        assert.deepEqual(run.incident.rca.dependencyAware, predictedRanking);
        assert.deepEqual(oracleTaggedRanking, predictedRanking);

        scenarioTest.diagnostic(
          `${scenario.id} / ${detector}: predicted=${predictedRanking.predictedRootCause}, ` +
          `groundTruth=${scenario.rootCause}, ` +
          `match=${predictedRanking.predictedRootCause === scenario.rootCause}`
        );
      });
    }
  }
});

test('unrelated services in the same window get separate incidents', async () => {
  await resetData();

  await postJson('/telemetry', {
    service: 'network-link',
    metric_name: 'packet_loss',
    metric_value: 10
  });
  await postJson('/telemetry', {
    service: 'payment-service',
    metric_name: 'latency_ms',
    metric_value: 700
  });

  const alerts = await getJson('/alerts');
  const incidents = await getJson('/incidents');
  assert.equal(alerts.length, 2);
  assert.notEqual(alerts[0].incidentId, alerts[1].incidentId);
  assert.equal(incidents.length, 2);
});

test('resolving a correlated incident resolves all linked alerts', async () => {
  await resetData();

  await postJson('/telemetry', {
    service: 'database-service',
    metric_name: 'latency_ms',
    metric_value: 700
  });
  await postJson('/telemetry', {
    service: 'order-service',
    metric_name: 'latency_ms',
    metric_value: 700
  });

  const [incident] = await getJson('/incidents');
  const response = await fetch(`${baseUrl}/incidents/${incident.id}/resolve`, {
    method: 'PATCH'
  });
  assert.equal(response.status, 200);

  const alerts = await getJson('/alerts');
  assert.equal(alerts.length, 2);
  assert.ok(alerts.every((alert) => alert.status === 'resolved'));
});

test('scenario alerts outside the correlation window start a new incident', async () => {
  await resetData();

  const firstRun = await postJson('/scenarios/DATABASE_HIDDEN_CASCADE_001/run', {
    seed: 1,
    startedAt: '2026-10-04T09:00:00.000Z'
  });
  const secondRun = await postJson('/scenarios/DATABASE_HIDDEN_CASCADE_001/run', {
    seed: 1,
    startedAt: '2026-10-04T09:02:00.000Z'
  });

  const incidents = await getJson('/incidents');
  const alerts = await getJson('/alerts');
  const firstRunAlerts = alerts.filter((alert) =>
    alert.evidence.some((evidence) => evidence.runId === firstRun.runId)
  );
  const secondRunAlerts = alerts.filter((alert) =>
    alert.evidence.some((evidence) => evidence.runId === secondRun.runId)
  );

  assert.equal(incidents.length, 2);
  assert.notEqual(firstRun.incident.id, secondRun.incident.id);
  assert.ok(firstRunAlerts.length > 0);
  assert.ok(secondRunAlerts.length > 0);
  assert.ok(firstRunAlerts.every((alert) =>
    alert.incidentId === firstRun.incident.id
  ));
  assert.ok(secondRunAlerts.every((alert) =>
    alert.incidentId === secondRun.incident.id
  ));
});

test('alert evidence preserves the original telemetry payload', async () => {
  await resetData();

  await postJson('/telemetry', {
    service: 'api-gateway',
    metric_name: 'latency_ms',
    metric_value: 650,
    log_message: 'request latency exceeded limit'
  });

  const [alert] = await getJson('/alerts');
  assert.equal(alert.service, 'api-gateway');
  assert.equal(alert.metricName, 'latency_ms');
  assert.equal(alert.evidence[0].evidence.metricValue, 650);
  assert.equal(
    alert.evidence[0].evidence.logMessage,
    'request latency exceeded limit'
  );

  const [incident] = await getJson('/incidents');
  assert.deepEqual(incident.alertIds, [alert.id]);
  assert.equal(incident.alertEvidence[0].evidence.telemetryId, alert.telemetryId);
});

test('scenario run history exposes detail and filtered telemetry', async () => {
  await resetData();

  const run = await postJson('/scenarios/DATABASE_HIDDEN_CASCADE_001/run', {
    detector: 'threshold',
    seed: 1,
    startedAt: '2026-10-04T09:00:00.000Z'
  });
  const runs = await getJson('/runs');
  const detail = await getJson(`/runs/${run.runId}`);
  const telemetry = await getJson(
    `/telemetry?runId=${run.runId}&scenarioId=${run.scenario.id}` +
    '&service=database-service&detector=threshold&from=2026-10-04T09:00:00.000Z&limit=2'
  );

  assert.ok(runs.some((item) => item.runId === run.runId));
  assert.equal(detail.run.runId, run.runId);
  assert.equal(detail.incident.id, run.incident.id);
  assert.ok(detail.alerts.length > 0);
  assert.ok(detail.rcaRanking.length > 0);
  assert.ok(detail.telemetryRecords.some((item) => item.isBaseline));
  assert.ok(telemetry.length > 0 && telemetry.length <= 2);
  assert.ok(telemetry.every((item) =>
    item.runId === run.runId &&
    item.scenarioId === run.scenario.id &&
    item.service === 'database-service' &&
    item.selectedDetector === 'threshold' &&
    new Date(item.timestamp) >= new Date('2026-10-04T09:00:00.000Z')
  ));
  assert.ok(telemetry.some((item) => item.incidentId === run.incident.id));
});

test('later correlated alerts do not mutate an earlier run detail snapshot', async () => {
  await resetData();

  const firstRun = await postJson('/scenarios/DATABASE_HIDDEN_CASCADE_001/run', {
    detector: 'threshold',
    seed: 1,
    startedAt: '2026-10-04T09:00:00.000Z'
  });
  const firstDetail = await getJson(`/runs/${firstRun.runId}`);
  const firstEvidenceCount = firstDetail.incident.alertEvidence.length;

  const secondRun = await postJson('/scenarios/DATABASE_HIDDEN_CASCADE_001/run', {
    detector: 'threshold',
    seed: 2,
    startedAt: '2026-10-04T09:00:30.000Z'
  });
  const historicalDetail = await getJson(`/runs/${firstRun.runId}`);
  const secondDetail = await getJson(`/runs/${secondRun.runId}`);

  assert.notEqual(secondRun.runId, firstRun.runId);
  assert.equal(historicalDetail.incident.alertEvidence.length, firstEvidenceCount);
  assert.ok(historicalDetail.alerts.every((alert) =>
    alert.evidence.every((item) => item.runId === firstRun.runId)
  ));
  assert.equal(secondDetail.incident.id, firstRun.incident.id);
  assert.ok(secondDetail.incident.alertEvidence.length > 0);
  assert.ok(secondDetail.incident.alertEvidence.every((item) =>
    item.evidence.runId === secondRun.runId
  ));
});

test('evaluation batches aggregate stored runs and export CSV and JSON', async () => {
  await resetData();
  const config = {
    scenarioIds: ['CPU_GATEWAY_001', 'DATABASE_CASCADE_001'],
    detectors: ['threshold', 'z-score'],
    repetitions: 2,
    seedStart: 41,
    variants: [
      'severity-only',
      'severity-plus-timing',
      'severity-timing-dependency',
      'full-rca'
    ]
  };
  const submitted = await fetch(`${baseUrl}/evaluation/ablation`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(config)
  });
  assert.equal(submitted.status, 202);
  const queued = await submitted.json();
  assert.equal(queued.status, 'queued');
  assert.equal(queued.totalRuns, 8);

  const batch = await waitForEvaluation(queued.evaluationId);
  assert.equal(batch.status, 'completed');
  assert.equal(batch.completedRuns, 8);
  assert.equal(batch.results.length, 8);
  assert.ok(batch.results.every((result) =>
    result.detectorResult.detector === result.detector &&
    result.runId && result.groundTruth &&
    result.startedAt && result.completedAt &&
    result.rcaRankings['severity-only'] &&
    result.rcaRankings['full-rca'] &&
    result.metrics.rca.length === 4
  ));

  const storedRun = await getJson(`/runs/${batch.results[0].runId}`);
  assert.equal(
    batch.results[0].metrics.detector.precision,
    storedRun.detectorEvaluation.precision
  );
  const thresholdResults = batch.results.filter((result) => result.detector === 'threshold');
  const expectedPrecision = thresholdResults.reduce(
    (sum, result) => sum + result.detectorResult.precision,
    0
  ) / thresholdResults.length;
  const aggregatePrecision = batch.aggregateMetrics.detectorMetrics.find(
    (metric) => metric.detector === 'threshold'
  ).precision;
  assert.equal(aggregatePrecision, Number(expectedPrecision.toFixed(4)));
  assert.equal(batch.aggregateMetrics.scenarioDetectorBreakdown.length, 4);
  assert.ok(batch.aggregateMetrics.rcaMetrics.every((metric) => metric.runCount === 4));
  assert.ok(batch.aggregateMetrics.alertCorrelation.rawAlertCount > 0);
  assert.ok(batch.results.every((result) =>
    result.alertMetrics.alertReductionRatio === Number((
      1 - result.alertMetrics.groupedIncidentCount / result.alertMetrics.rawAlertCount
    ).toFixed(4))
  ));

  const listed = await getJson('/evaluation/runs');
  assert.ok(listed.some((item) => item.evaluationId === batch.evaluationId));

  const csvResponse = await fetch(
    `${baseUrl}/evaluation/runs/${batch.evaluationId}/export?format=csv`
  );
  assert.equal(csvResponse.status, 200);
  const csv = await csvResponse.text();
  assert.match(csv, /evaluationId,scenarioId,detector,repetition,seed,runId/);
  assert.match(csv, /predictedRootCause,rcaRanking,precision/);
  assert.match(csv, /full-rca/);
  assert.equal(csv.split('\r\n').length, 33);

  const jsonResponse = await fetch(
    `${baseUrl}/evaluation/ablation/${batch.evaluationId}/export?format=json`
  );
  assert.equal(jsonResponse.status, 200);
  const exportedJson = await jsonResponse.json();
  assert.equal(exportedJson.results.length, 8);
  assert.equal(exportedJson.aggregateMetrics.detectorMetrics.length, 2);
  assert.equal(exportedJson.aggregateMetrics.rcaMetrics.length, 8);
  assert.ok(exportedJson.aggregateMetrics.rcaMetrics.some((metric) => metric.method === 'full-rca'));

  const ablationDetail = await getJson(`/evaluation/ablation/${batch.evaluationId}`);
  assert.equal(ablationDetail.results.length, 8);
});

test('evaluation batch validation rejects unsupported scenarios and detectors', async () => {
  const invalidScenario = await fetch(`${baseUrl}/evaluation/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scenarioIds: ['unknown'],
      detectors: ['threshold'],
      repetitions: 1,
      seedStart: 1
    })
  });
  assert.equal(invalidScenario.status, 400);
  assert.match((await invalidScenario.json()).error, /Unknown scenarioId/);

  const invalidDetector = await fetch(`${baseUrl}/evaluation/runs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      scenarioIds: ['CPU_GATEWAY_001'],
      detectors: ['unsupported'],
      repetitions: 1,
      seedStart: 1
    })
  });
  assert.equal(invalidDetector.status, 400);
  assert.match((await invalidDetector.json()).error, /detectors must contain only/);
});

test('run and telemetry query inputs return clear client errors', async () => {
  const malformedRunId = await fetch(`${baseUrl}/runs/not-a-uuid`);
  assert.equal(malformedRunId.status, 400);
  assert.deepEqual(await malformedRunId.json(), { error: 'runId must be a UUID' });

  const invalidLimit = await fetch(`${baseUrl}/runs?limit=0`);
  assert.equal(invalidLimit.status, 400);
  assert.match((await invalidLimit.json()).error, /limit/);

  const invalidDate = await fetch(`${baseUrl}/telemetry?from=not-a-date`);
  assert.equal(invalidDate.status, 400);
  assert.deepEqual(await invalidDate.json(), { error: 'from must be a valid date' });

  const unsupportedDetector = await fetch(`${baseUrl}/scenarios/CPU_GATEWAY_001/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ detector: 'unsupported' })
  });
  assert.equal(unsupportedDetector.status, 400);
  assert.deepEqual(await unsupportedDetector.json(), {
    error: 'detector must be threshold, z-score, or isolation-forest'
  });

  const missingRun = await fetch(
    `${baseUrl}/runs/00000000-0000-4000-8000-000000000000`
  );
  assert.equal(missingRun.status, 404);
  assert.deepEqual(await missingRun.json(), { error: 'Scenario run not found' });
});