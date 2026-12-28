function average(values) {
  const finiteValues = values.filter(Number.isFinite);
  if (finiteValues.length === 0) {
    return null;
  }

  return Number((finiteValues.reduce((sum, value) => sum + value, 0) / finiteValues.length).toFixed(4));
}

function groupBy(records, keySelector) {
  const groups = new Map();
  records.forEach((record) => {
    const key = keySelector(record);
    const group = groups.get(key) || [];
    group.push(record);
    groups.set(key, group);
  });
  return groups;
}

function summarizeDetectorMetrics(records) {
  return {
    runCount: records.length,
    precision: average(records.map((record) => record.metrics.detector.precision)),
    recall: average(records.map((record) => record.metrics.detector.recall)),
    f1Score: average(records.map((record) => record.metrics.detector.f1Score)),
    falsePositiveRate: average(records.map((record) => record.metrics.detector.falsePositiveRate)),
    detectionDelaySeconds: average(records.map((record) => record.metrics.detector.detectionDelaySeconds))
  };
}

function summarizeRcaMetrics(records) {
  const methodGroups = groupBy(
    records.flatMap((record) => record.metrics.rca.map((metric) => ({
      ...metric,
      detector: record.detector
    }))),
    (metric) => `${metric.detector}\u0000${metric.method}`
  );

  return [...methodGroups.values()].map((metrics) => ({
    detector: metrics[0].detector,
    method: metrics[0].method,
    runCount: metrics.length,
    top1Accuracy: average(metrics.map((metric) => Number(metric.top1Correct))),
    top3Accuracy: average(metrics.map((metric) => Number(metric.top3Correct))),
    meanReciprocalRank: average(metrics.map((metric) => metric.reciprocalRank)),
    diagnosisLatencyMs: average(metrics.map((metric) => metric.diagnosisLatencyMs))
  }));
}

function summarizeAlertCorrelation(records) {
  const rawAlertCount = records.reduce(
    (sum, record) => sum + record.alertMetrics.rawAlertCount,
    0
  );
  const groupedIncidentCount = records.reduce(
    (sum, record) => sum + record.alertMetrics.groupedIncidentCount,
    0
  );

  return {
    runCount: records.length,
    rawAlertCount,
    groupedIncidentCount,
    alertReductionRatio: rawAlertCount === 0
      ? 0
      : Number((1 - groupedIncidentCount / rawAlertCount).toFixed(4))
  };
}

function summarizeGroup(records) {
  return {
    detectorMetrics: summarizeDetectorMetrics(records),
    rcaMetrics: summarizeRcaMetrics(records),
    alertCorrelation: summarizeAlertCorrelation(records)
  };
}

function aggregateEvaluationResults(records) {
  const byScenario = groupBy(records, (record) => record.scenarioId);
  const byDetector = groupBy(records, (record) => record.detector);
  const byScenarioDetector = groupBy(
    records,
    (record) => `${record.scenarioId}\u0000${record.detector}`
  );

  const detectorMetrics = [...byDetector.entries()].map(([detector, group]) => ({
    detector,
    ...summarizeDetectorMetrics(group)
  }));
  const rcaMetrics = summarizeRcaMetrics(records);
  const scenarioBreakdown = [...byScenario.entries()].map(([scenarioId, group]) => ({
    scenarioId,
    ...summarizeGroup(group)
  }));
  const detectorBreakdown = [...byDetector.entries()].map(([detector, group]) => ({
    detector,
    ...summarizeGroup(group)
  }));
  const scenarioDetectorBreakdown = [...byScenarioDetector.entries()].map(([, group]) => ({
    scenarioId: group[0].scenarioId,
    detector: group[0].detector,
    ...summarizeGroup(group)
  }));

  return {
    detectorMetrics,
    rcaMetrics,
    alertCorrelation: summarizeAlertCorrelation(records),
    scenarioBreakdown,
    detectorBreakdown,
    scenarioDetectorBreakdown
  };
}

module.exports = {
  average,
  summarizeDetectorMetrics,
  summarizeRcaMetrics,
  summarizeAlertCorrelation,
  aggregateEvaluationResults
};