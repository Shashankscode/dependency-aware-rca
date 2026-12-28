function calculateReciprocalRank(
  ranking,
  actualRootCause
) {
  const position = ranking.findIndex(
    (item) => item.service === actualRootCause
  );

  if (position === -1) {
    return 0;
  }

  return 1 / (position + 1);
}

function roundMetric(value, digits = 4) {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Number(value.toFixed(digits));
}

function isThresholdAnomaly(item) {
  return Boolean(
    item.detectedSeverity ||
    item.isAnomaly ||
    item.anomaly === true
  );
}

function isZScoreAnomaly(item) {
  return Boolean(
    item.zScoreAnomaly === true ||
    item.zScoreSeverity ||
    (
      Number.isFinite(Number(item.zScore)) &&
      Number(item.zScore) >= 2.5
    )
  );
}

function isIsolationForestAnomaly(item) {
  return item.isolationForestAnomaly === true;
}

function getDetectorPrediction(
  item,
  detector
) {
  if (detector === 'z-score') {
    return isZScoreAnomaly(item);
  }
  if (detector === 'isolation-forest') {
    return isIsolationForestAnomaly(item);
  }

  return isThresholdAnomaly(item);
}

function calculateDetectionDelaySeconds(
  anomalyRecords,
  faultStartTime,
  detector
) {
  if (!faultStartTime || anomalyRecords.length === 0) {
    return null;
  }

  const faultStart = new Date(
    faultStartTime
  ).getTime();

  const detectedTimes = anomalyRecords
    .filter((item) =>
      getDetectorPrediction(item, detector)
    )
    .map((item) =>
      new Date(item.timestamp).getTime()
    )
    .filter((time) => Number.isFinite(time));

  if (detectedTimes.length === 0) {
    return null;
  }

  const firstDetectedTime = Math.min(
    ...detectedTimes
  );

  return roundMetric(
    Math.max(
      0,
      (firstDetectedTime - faultStart) / 1000
    ),
    2
  );
}

function evaluateAnomalyDetection({
  detector,
  normalTelemetry,
  generatedTelemetry,
  thresholdTelemetry,
  zScoreTelemetry,
  isolationForestTelemetry,
  isolationForestNormalTelemetry,
  faultStartTime
}) {
  const normalRecords = normalTelemetry || [];
  const faultRecords = generatedTelemetry || [];

  const thresholdMap = new Map(
    (thresholdTelemetry || []).map((item) => [
      item.id,
      item
    ])
  );

  const zScoreMap = new Map(
    (zScoreTelemetry || []).map((item) => [
      item.id,
      item
    ])
  );

  const isolationForestMap = new Map(
    (isolationForestTelemetry || []).map((item) => [
      item.id,
      item
    ])
  );
  const isolationForestNormalMap = new Map(
    (isolationForestNormalTelemetry || []).map((item) => [
      item.id,
      item
    ])
  );

  let truePositive = 0;
  let falsePositive = 0;
  let trueNegative = 0;
  let falseNegative = 0;

  const classifiedFaultRecords = faultRecords.map(
    (originalRecord) => {
      const detectorRecord =
        detector === 'z-score'
          ? (
              zScoreMap.get(originalRecord.id) ||
              originalRecord
            )
          : detector === 'isolation-forest'
            ? (
                isolationForestMap.get(originalRecord.id) ||
                originalRecord
              )
          : (
              thresholdMap.get(originalRecord.id) ||
              originalRecord
            );

      const predictedAnomaly =
        getDetectorPrediction(
          detectorRecord,
          detector
        );

      if (predictedAnomaly) {
        truePositive += 1;
      } else {
        falseNegative += 1;
      }

      return detectorRecord;
    }
  );

  normalRecords.forEach((originalRecord) => {
    const detectorRecord =
      detector === 'z-score'
        ? (
            zScoreMap.get(originalRecord.id) ||
            originalRecord
          )
        : detector === 'isolation-forest'
          ? (
              isolationForestNormalMap.get(originalRecord.id) ||
              originalRecord
            )
        : (
            thresholdMap.get(originalRecord.id) ||
            originalRecord
          );

    const predictedAnomaly =
      getDetectorPrediction(
        detectorRecord,
        detector
      );

    if (predictedAnomaly) {
      falsePositive += 1;
    } else {
      trueNegative += 1;
    }
  });

  const precision =
    truePositive + falsePositive === 0
      ? 0
      : truePositive /
        (truePositive + falsePositive);

  const recall =
    truePositive + falseNegative === 0
      ? 0
      : truePositive /
        (truePositive + falseNegative);

  const f1Score =
    precision + recall === 0
      ? 0
      : (
          2 * precision * recall
        ) / (
          precision + recall
        );

  const falsePositiveRate =
    falsePositive + trueNegative === 0
      ? 0
      : falsePositive /
        (falsePositive + trueNegative);

  const detectionDelaySeconds =
    calculateDetectionDelaySeconds(
      classifiedFaultRecords,
      faultStartTime,
      detector
    );

  return {
    detector,

    groundTruth: {
      normalRecords: normalRecords.length,
      anomalyRecords: faultRecords.length
    },

    confusionMatrix: {
      truePositive,
      falsePositive,
      trueNegative,
      falseNegative
    },

    precision: roundMetric(precision),
    recall: roundMetric(recall),
    f1Score: roundMetric(f1Score),
    falsePositiveRate: roundMetric(
      falsePositiveRate
    ),

    detectionDelaySeconds
  };
}

function evaluateRcaResult(result) {
  const actualRootCause =
    result.incident.groundTruthRootCause;

  const methods = [
    {
      name: 'severity-only',
      result: result.incident.rca.baseline
    },
    {
      name: 'severity-plus-timing',
      result: result.incident.rca.timingAware
    },
    {
      name: 'severity-timing-dependency',
      result: result.incident.rca.dependencyAware
    },
    {
      name: 'full-rca',
      result: result.incident.rca.fullRca
    }
  ];

  return methods.map((method) => {
    const ranking =
      method.result.ranking || [];

    const predictedRootCause =
      method.result.predictedRootCause;

    const top3 = ranking
      .slice(0, 3)
      .map((item) => item.service);

    const rootCauseIndex = ranking.findIndex(
      (item) => item.service === actualRootCause
    );

    return {
      method: method.name,

      actualRootCause,

      predictedRootCause,

      top1Correct:
        predictedRootCause === actualRootCause,

      top3Correct:
        top3.includes(actualRootCause),

      reciprocalRank:
        calculateReciprocalRank(
          ranking,
          actualRootCause
        ),

      rank:
        rootCauseIndex === -1
          ? null
          : rootCauseIndex + 1
    };
  });
}

module.exports = {
  evaluateRcaResult,
  evaluateAnomalyDetection
};