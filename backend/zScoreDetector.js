const EVENT_ANOMALY_METRICS = new Set([
  'service_crash',
  'database_unavailable'
]);

function isCriticalEvent(metricName, metricValue) {
  return (
    EVENT_ANOMALY_METRICS.has(metricName) &&
    Number(metricValue) >= 1
  );
}

function calculateMean(values) {
  if (values.length === 0) {
    return 0;
  }

  const total = values.reduce(
    (sum, value) => sum + value,
    0
  );

  return total / values.length;
}

function calculateStandardDeviation(values, mean) {
  if (values.length === 0) {
    return 0;
  }

  const variance = values.reduce(
    (sum, value) => {
      const difference = value - mean;

      return sum + difference * difference;
    },
    0
  ) / values.length;

  return Math.sqrt(variance);
}

function buildBaselineStatistics(normalTelemetry) {
  const groupedValues = {};

  for (const item of normalTelemetry) {
    const key = `${item.service}:${item.metric_name}`;

    if (!groupedValues[key]) {
      groupedValues[key] = [];
    }

    groupedValues[key].push(Number(item.metric_value));
  }

  const statistics = {};

  for (const [key, values] of Object.entries(groupedValues)) {
    const mean = calculateMean(values);

    const standardDeviation = calculateStandardDeviation(
      values,
      mean
    );

    statistics[key] = {
      mean: Number(mean.toFixed(3)),
      standardDeviation: Number(
        standardDeviation.toFixed(3)
      ),
      sampleCount: values.length
    };
  }

  return statistics;
}

function calculateZScore(value, mean, standardDeviation) {
  if (standardDeviation === 0) {
    return value === mean ? 0 : 10;
  }

  return Math.abs(
    (value - mean) / standardDeviation
  );
}

function zScoreSeverity(zScore) {
  if (zScore >= 4) {
    return 'critical';
  }

  if (zScore >= 2) {
    return 'warning';
  }

  return 'info';
}

function detectZScoreAnomalies(
  telemetry,
  baselineStatistics
) {
  return telemetry.map((item) => {
    const metricName = item.metric_name;
    const metricValue = Number(item.metric_value);

    /*
     * Binary failure events are handled directly.
     * A crash or unavailable database is already explicit evidence,
     * so it does not need statistical Z-score detection.
     */
    if (isCriticalEvent(metricName, metricValue)) {
      return {
        ...item,
        zScore: null,
        zScoreSeverity: 'critical',
        zScoreAnomaly: true,
        isAnomaly: true,
        zScoreDetector: 'z-score',
        detectionReason: 'Explicit critical service event'
      };
    }

    const key = `${item.service}:${metricName}`;

    const baseline = baselineStatistics[key] || {
      mean: 0,
      standardDeviation: 0,
      sampleCount: 0
    };

    const zScore = calculateZScore(
      metricValue,
      Number(baseline.mean),
      Number(baseline.standardDeviation)
    );

    const severity = zScoreSeverity(zScore);

    return {
      ...item,
      zScore: Number(zScore.toFixed(3)),
      zScoreSeverity: severity,
      zScoreAnomaly: severity !== 'info',
      isAnomaly: severity !== 'info',
      zScoreDetector: 'z-score',
      detectionReason: 'Z-score comparison with normal telemetry baseline'
    };
  });
}

module.exports = {
  calculateMean,
  calculateStandardDeviation,
  buildBaselineStatistics,
  calculateZScore,
  zScoreSeverity,
  detectZScoreAnomalies
};