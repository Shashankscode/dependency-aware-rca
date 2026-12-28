const crypto = require('crypto');

const PREDICTION_HORIZON_SECONDS = 60;
const MAX_RECENT_SAMPLES = 10;

const metricThresholds = {
  cpu_usage: 85,
  memory_usage: 85,
  latency_ms: 500,
  error_rate: 5,
  packet_loss: 5
};

function calculatePrediction({
  runId,
  incidentId,
  service,
  metric,
  telemetry,
  generatedAt = new Date().toISOString()
}) {
  if (!Object.hasOwn(metricThresholds, metric)) {
    throw new Error(`Unsupported prediction metric: ${metric}`);
  }

  const samples = telemetry
    .filter((item) =>
      item.service === service &&
      (item.metric_name ?? item.metricName) === metric &&
      Number.isFinite(Number(item.metric_value ?? item.metricValue)) &&
      Number.isFinite(new Date(item.timestamp).getTime())
    )
    .map((item) => ({
      timestamp: new Date(item.timestamp).getTime(),
      value: Number(item.metric_value ?? item.metricValue)
    }))
    .sort((first, second) => first.timestamp - second.timestamp)
    .slice(-MAX_RECENT_SAMPLES);

  if (samples.length < 2) {
    throw new Error('At least two timestamped telemetry samples are required');
  }

  const times = samples.map((sample) => sample.timestamp);
  const values = samples.map((sample) => sample.value);
  const meanTime = times.reduce((sum, value) => sum + value, 0) / times.length;
  const meanValue = values.reduce((sum, value) => sum + value, 0) / values.length;
  const timeVariance = times.reduce(
    (sum, value) => sum + ((value - meanTime) ** 2),
    0
  );

  if (timeVariance === 0) {
    throw new Error('Telemetry samples must have distinct timestamps');
  }

  const slope = times.reduce(
    (sum, time, index) => sum + ((time - meanTime) * (values[index] - meanValue)),
    0
  ) / timeVariance;
  const intercept = meanValue - slope * meanTime;
  const predictedValues = times.map((time) => intercept + slope * time);
  const residualSumSquares = values.reduce(
    (sum, value, index) => sum + ((value - predictedValues[index]) ** 2),
    0
  );
  const totalSumSquares = values.reduce(
    (sum, value) => sum + ((value - meanValue) ** 2),
    0
  );
  const uncertainty = Math.sqrt(residualSumSquares / samples.length);
  const fit = totalSumSquares === 0
    ? (residualSumSquares === 0 ? 1 : 0)
    : Math.max(0, 1 - residualSumSquares / totalSumSquares);
  const confidence = Number((fit * Math.min(samples.length / MAX_RECENT_SAMPLES, 1)).toFixed(3));
  const currentValue = values[values.length - 1];
  const currentTime = times[times.length - 1];
  const threshold = metricThresholds[metric];
  const predictedValue = Number((
    currentValue + slope * PREDICTION_HORIZON_SECONDS * 1000
  ).toFixed(3));
  const timeToThresholdSeconds = currentValue >= threshold
    ? 0
    : slope > 0
      ? Number(((threshold - currentValue) / slope / 1000).toFixed(3))
      : null;
  const predictedCrossingTime = timeToThresholdSeconds === null
    ? null
    : new Date(currentTime + timeToThresholdSeconds * 1000).toISOString();

  return {
    predictionId: crypto.randomUUID(),
    runId,
    incidentId: incidentId == null ? null : String(incidentId),
    service,
    metric,
    currentValue,
    threshold,
    predictedValue,
    predictedCrossingTime,
    timeToThresholdSeconds,
    confidence,
    uncertainty: Number(uncertainty.toFixed(3)),
    generatedAt,
    estimate: true,
    label: 'Estimate, not a confirmed incident',
    method: '10-sample least-squares linear trend',
    forecastHorizonSeconds: PREDICTION_HORIZON_SECONDS
  };
}

module.exports = {
  metricThresholds,
  calculatePrediction
};
