const crypto = require('crypto');

const normalMetricProfiles = {
  frontend: {
    cpu_usage: { min: 20, max: 45 },
    memory_usage: { min: 35, max: 60 },
    latency_ms: { min: 80, max: 170 },
    error_rate: { min: 0, max: 1 }
  },

  'api-gateway': {
    cpu_usage: { min: 25, max: 55 },
    memory_usage: { min: 35, max: 65 },
    latency_ms: { min: 70, max: 160 },
    error_rate: { min: 0, max: 1 }
  },

  'authentication-service': {
    cpu_usage: { min: 20, max: 50 },
    memory_usage: { min: 35, max: 60 },
    latency_ms: { min: 60, max: 140 },
    error_rate: { min: 0, max: 1 }
  },

  'order-service': {
    cpu_usage: { min: 25, max: 60 },
    memory_usage: { min: 40, max: 70 },
    latency_ms: { min: 80, max: 180 },
    error_rate: { min: 0, max: 2 }
  },

  'database-service': {
    cpu_usage: { min: 20, max: 55 },
    memory_usage: { min: 40, max: 70 },
    latency_ms: { min: 40, max: 130 },
    error_rate: { min: 0, max: 1 }
  },

  'payment-service': {
    cpu_usage: { min: 15, max: 45 },
    memory_usage: { min: 30, max: 60 },
    latency_ms: { min: 90, max: 190 },
    error_rate: { min: 0, max: 2 }
  },

  'network-link': {
    packet_loss: { min: 0, max: 1 },
    latency_ms: { min: 10, max: 50 }
  }
};
function randomValue(min, max, decimals = 2) {
  const value = Math.random() * (max - min) + min;

  return Number(value.toFixed(decimals));
}

function createNormalTelemetry({
  runId,
  scenarioId,
  startedAt,
  groundTruthRootCause
}) {
  const records = [];
  const baselineStart = startedAt.getTime() - 60000;
  const sampleCount = 10;

  Object.entries(normalMetricProfiles).forEach(
    ([service, metrics]) => {
      Object.entries(metrics).forEach(
        ([metricName, range]) => {
          for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
            records.push({
              id: crypto.randomUUID(),
              runId,
              scenarioId,
              timestamp: new Date(
                baselineStart + sampleIndex * 1000
              ).toISOString(),
              service,
              type: 'metric',
              metric_name: metricName,
              metric_value: randomValue(
                range.min,
                range.max
              ),
              severity: 'info',
              log_message: `Normal baseline telemetry for ${service}`,
              isInjectedFault: false,
              isBaseline: true,
              groundTruthRootCause
            });
          }
        }
      );
    }
  );

  return records;
}

module.exports = {
  normalMetricProfiles,
  createNormalTelemetry
};