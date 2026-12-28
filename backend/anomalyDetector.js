const detectionRules = {
  cpu_usage: {
    warning: 75,
    critical: 90
  },

  memory_usage: {
    warning: 75,
    critical: 90
  },

  latency_ms: {
    warning: 500,
    critical: 800
  },

  error_rate: {
    warning: 5,
    critical: 20
  },

  packet_loss: {
    warning: 3,
    critical: 8
  },

  database_unavailable: {
    warning: 1,
    critical: 1
  },

  service_crash: {
    warning: 1,
    critical: 1
  }
};

function detectSeverity(metricName, metricValue) {
  const rule = detectionRules[metricName];

  if (!rule) {
    return 'info';
  }

  if (metricValue >= rule.critical) {
    return 'critical';
  }

  if (metricValue >= rule.warning) {
    return 'warning';
  }

  return 'info';
}

function detectAnomalies(telemetry) {
  return telemetry.map((item) => {
    const detectedSeverity = detectSeverity(
      item.metric_name,
      Number(item.metric_value)
    );

    const detectedSeverityScore =
      detectedSeverity === 'critical'
        ? 1
        : detectedSeverity === 'warning'
          ? 0.6
          : 0;

    return {
      ...item,
      detectedSeverity,
      detectedSeverityScore,
      isAnomaly: detectedSeverity !== 'info',
      detector: 'threshold'
    };
  });
}

module.exports = {
  detectionRules,
  detectSeverity,
  detectAnomalies
};