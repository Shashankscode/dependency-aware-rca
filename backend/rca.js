const {
  getAllDependents
} = require('./topology');

const SEVERITY_LABEL_SCORES = {
  info: 0.25,
  warning: 0.50,
  critical: 1.00
};

const RCA_WEIGHTS = {
  severity: 0.25,
  timing: 0.25,
  dependency: 0.30,
  upstreamPenalty: 0.40
};

const FULL_RCA_WEIGHTS = {
  severity: 0.20,
  timing: 0.20,
  dependency: 0.25,
  propagationConsistency: 0.20,
  correlatedEvidence: 0.15,
  upstreamPenalty: 0.40
};

function clamp(value, min = 0, max = 1) {
  return Math.min(Math.max(value, min), max);
}

function getNumericSeverity(telemetryItem) {
  const zScore = Number(
    telemetryItem.zScore
  );

  if (
    Number.isFinite(zScore) &&
    zScore > 0
  ) {
    return zScore;
  }

  const detectedSeverity = Number(
  telemetryItem.detectedSeverityScore
);

  if (
    Number.isFinite(detectedSeverity) &&
    detectedSeverity > 0
  ) {
    return detectedSeverity;
  }

  const anomalyScore = Number(
    telemetryItem.anomalyScore
  );

  if (
    Number.isFinite(anomalyScore) &&
    anomalyScore > 0
  ) {
    return anomalyScore;
  }

  const directSeverity = Number(
    telemetryItem.severity
  );

  if (
    Number.isFinite(directSeverity) &&
    directSeverity > 0
  ) {
    return directSeverity;
  }

  const severityLabel = String(
    telemetryItem.severity || 'info'
  ).toLowerCase();

  return (
    SEVERITY_LABEL_SCORES[severityLabel] ||
    0
  );
}
function normalizeSeverityScores(serviceData) {
  const values = Object.values(serviceData).map(
    (item) => item.rawSeverity
  );

  const maximumSeverity = Math.max(
    ...values,
    1
  );

  Object.values(serviceData).forEach((item) => {
    item.severityScore = Number(
      clamp(
        item.rawSeverity / maximumSeverity
      ).toFixed(4)
    );
  });
}

function createServiceData(telemetry) {
  const serviceData = {};

  for (const item of telemetry) {
    const service = item.service;

    const timestamp = new Date(
      item.timestamp
    ).getTime();

    if (!serviceData[service]) {
      serviceData[service] = {
        service,
        firstAnomalyTime: timestamp,
        lastAnomalyTime: timestamp,
        rawSeverity: 0,
        severityScore: 0,
        evidenceCount: 0,
        evidence: []
      };
    }

    serviceData[service].firstAnomalyTime = Math.min(
      serviceData[service].firstAnomalyTime,
      timestamp
    );

    serviceData[service].lastAnomalyTime = Math.max(
      serviceData[service].lastAnomalyTime,
      timestamp
    );

    const rawSeverity = getNumericSeverity(item);

    serviceData[service].rawSeverity = Math.max(
      serviceData[service].rawSeverity,
      rawSeverity
    );

    serviceData[service].evidenceCount += 1;

    serviceData[service].evidence.push({
      metricName: item.metric_name,
      metricValue: item.metric_value,
      severity: item.severity,
      numericSeverity: rawSeverity,
      timestamp: item.timestamp,
      message: item.log_message
    });
  }

  normalizeSeverityScores(serviceData);

  return serviceData;
}

function calculateTimingScore(
  firstAnomalyTime,
  earliestTime,
  latestTime
) {
  const timeRange = Math.max(
    latestTime - earliestTime,
    1
  );
  const delay = firstAnomalyTime - earliestTime;

  return Number(
    clamp(
      1 - delay / timeRange
    ).toFixed(4)
  );
}

function getUpstreamAnomalyPenalty(
  candidateService,
  serviceData
) {
  const candidateTime =
    serviceData[candidateService]
      .firstAnomalyTime;

  const abnormalUpstreamServices = Object.values(
    serviceData
  ).filter((service) => {
    if (service.service === candidateService) {
      return false;
    }

    const upstreamDependents = getAllDependents(
      service.service
    );

    const reachesCandidate =
      upstreamDependents.includes(
        candidateService
      );

    const occurredEarlierOrSameTime =
  service.firstAnomalyTime <= candidateTime;

return reachesCandidate && occurredEarlierOrSameTime;
  });

  const penalty = abnormalUpstreamServices.length > 0
    ? 1
    : 0;

  return {
    upstreamPenalty: penalty,
    abnormalUpstreamServices:
      abnormalUpstreamServices.map(
        (item) => item.service
      )
  };
}

function sortAndRankCandidates(candidates) {
  return candidates
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }

      const aTime = new Date(
        a.firstAnomalyTime
      ).getTime();

      const bTime = new Date(
        b.firstAnomalyTime
      ).getTime();

      if (aTime !== bTime) {
        return aTime - bTime;
      }

      if (
        a.upstreamPenalty !==
        b.upstreamPenalty
      ) {
        return (
          a.upstreamPenalty -
          b.upstreamPenalty
        );
      }

      return a.service.localeCompare(
        b.service
      );
    })
    .map((item, index) => ({
      rank: index + 1,
      ...item
    }));
}

function calculateSeverityRca(telemetry) {
  const serviceData = createServiceData(
    telemetry
  );

  const ranking = sortAndRankCandidates(
    Object.values(serviceData).map((item) => ({
      service: item.service,

      score: Number(
        item.severityScore.toFixed(4)
      ),

      rawSeverity: Number(
        item.rawSeverity.toFixed(4)
      ),

      severityScore: item.severityScore,

      evidenceCount: item.evidenceCount,

      evidence: item.evidence,

      firstAnomalyTime: new Date(
        item.firstAnomalyTime
      ).toISOString(),

      timingScore: null,
      dependencyScore: null,
      upstreamPenalty: 0
    }))
  );

  return {
    method: 'severity-only',

    weights: {
      severity: 1,
      timing: 0,
      dependency: 0,
      upstreamPenalty: 0
    },

    predictedRootCause:
      ranking.length > 0
        ? ranking[0].service
        : null,

    ranking
  };
}

function calculateTimingRca(telemetry) {
  const serviceData = createServiceData(
    telemetry
  );

  const services = Object.values(serviceData);

  if (services.length === 0) {
    return {
      method: 'severity-plus-timing',
      predictedRootCause: null,
      ranking: []
    };
  }

  const earliestTime = Math.min(
    ...services.map(
      (item) => item.firstAnomalyTime
    )
  );

  const latestTime = Math.max(
    ...services.map(
      (item) => item.firstAnomalyTime
    )
  );

  const ranking = sortAndRankCandidates(
    services.map((item) => {
      const timingScore = calculateTimingScore(
        item.firstAnomalyTime,
        earliestTime,
        latestTime
      );

      const score =
        0.50 * item.severityScore +
        0.50 * timingScore;

      return {
        service: item.service,

        score: Number(
          score.toFixed(4)
        ),

        rawSeverity: Number(
          item.rawSeverity.toFixed(4)
        ),

        severityScore: item.severityScore,
        timingScore,

        dependencyScore: null,
        upstreamPenalty: 0,

        firstAnomalyTime: new Date(
          item.firstAnomalyTime
        ).toISOString(),

        evidenceCount: item.evidenceCount,
        evidence: item.evidence
      };
    })
  );

  return {
    method: 'severity-plus-timing',

    weights: {
      severity: 0.50,
      timing: 0.50,
      dependency: 0,
      upstreamPenalty: 0
    },

    predictedRootCause:
      ranking.length > 0
        ? ranking[0].service
        : null,

    ranking
  };
}

function calculateDependencyAwareRca(telemetry) {
  const serviceData = createServiceData(
    telemetry
  );

  const services = Object.values(serviceData);

  if (services.length === 0) {
    return {
      method: 'severity-timing-dependency',
      predictedRootCause: null,
      ranking: []
    };
  }

  const earliestTime = Math.min(
    ...services.map(
      (item) => item.firstAnomalyTime
    )
  );

  const latestTime = Math.max(
    ...services.map(
      (item) => item.firstAnomalyTime
    )
  );

  const ranking = sortAndRankCandidates(
    services.map((item) => {
      const dependents = getAllDependents(
        item.service
      );

      const abnormalDependents = dependents.filter(
        (dependentService) => {
          const dependentData =
            serviceData[dependentService];

          if (!dependentData) {
            return false;
          }

          return (
  dependentData.firstAnomalyTime >=
  item.firstAnomalyTime
);
        }
      );

      const dependencyScore =
        dependents.length === 0
          ? 0
          : Number(
              (
                abnormalDependents.length /
                dependents.length
              ).toFixed(4)
            );

      const timingScore = calculateTimingScore(
        item.firstAnomalyTime,
        earliestTime,
        latestTime
      );

      const {
        upstreamPenalty,
        abnormalUpstreamServices
      } = getUpstreamAnomalyPenalty(
        item.service,
        serviceData
      );

      const baseScore =
        RCA_WEIGHTS.severity *
          item.severityScore +
        RCA_WEIGHTS.timing *
          timingScore +
        RCA_WEIGHTS.dependency *
          dependencyScore;

      const score =
        baseScore -
        RCA_WEIGHTS.upstreamPenalty *
          upstreamPenalty;

      return {
        service: item.service,

        score: Number(
          score.toFixed(4)
        ),

        baseScore: Number(
          baseScore.toFixed(4)
        ),

        rawSeverity: Number(
          item.rawSeverity.toFixed(4)
        ),

        severityScore: item.severityScore,
        timingScore,
        dependencyScore,
        upstreamPenalty,

        abnormalUpstreamServices,

        firstAnomalyTime: new Date(
          item.firstAnomalyTime
        ).toISOString(),

        evidenceCount: item.evidenceCount,

        allDependents: dependents,
        abnormalDependents,

        evidence: item.evidence
      };
    })
  );

  return {
    method: 'severity-timing-dependency',

    weights: RCA_WEIGHTS,

    predictedRootCause:
      ranking.length > 0
        ? ranking[0].service
        : null,

    ranking
  };
}

function getDistinctAlertCountsByService(incident, candidateServices) {
  const linkedAlertIds = new Set(
    (Array.isArray(incident?.alertIds) ? incident.alertIds : [])
      .filter((id) => id != null)
      .map(String)
  );
  const alertIdsByService = new Map();

  for (const record of Array.isArray(incident?.alertEvidence)
    ? incident.alertEvidence
    : []) {
    if (record.alertId == null || !linkedAlertIds.has(String(record.alertId))) {
      continue;
    }

    const service = record.evidence?.service;
    if (typeof service !== 'string' || service.length === 0 ||
        !candidateServices.has(service)) {
      continue;
    }

    const alertIds = alertIdsByService.get(service) || new Set();
    alertIds.add(String(record.alertId));
    alertIdsByService.set(service, alertIds);
  }

  return new Map([...alertIdsByService.entries()].map(([service, alertIds]) => [
    service,
    alertIds.size
  ]));
}

function calculateFullRca(telemetry, incident) {
  const serviceData = createServiceData(telemetry);
  const services = Object.values(serviceData);
  if (services.length === 0) {
    return {
      method: 'full-rca',
      weights: FULL_RCA_WEIGHTS,
      predictedRootCause: null,
      ranking: []
    };
  }

  const earliestTime = Math.min(...services.map((item) => item.firstAnomalyTime));
  const latestTime = Math.max(...services.map((item) => item.firstAnomalyTime));
  const candidateServices = new Set(services.map((item) => item.service));
  const alertCounts = getDistinctAlertCountsByService(incident, candidateServices);
  const maximumAlertCount = Math.max(...alertCounts.values(), 0);

  const ranking = sortAndRankCandidates(services.map((item) => {
    const dependents = getAllDependents(item.service);
    const anomalousDependents = dependents
      .map((service) => serviceData[service])
      .filter(Boolean);
    const abnormalDependents = anomalousDependents.filter(
      (dependent) => dependent.firstAnomalyTime >= item.firstAnomalyTime
    );
    const dependencyScore = dependents.length === 0
      ? 0
      : Number((abnormalDependents.length / dependents.length).toFixed(4));
    const propagatedDependents = anomalousDependents.filter(
      (dependent) => dependent.firstAnomalyTime > item.firstAnomalyTime
    );
    const propagationConsistencyScore = anomalousDependents.length === 0
      ? 0
      : propagatedDependents.length / anomalousDependents.length;
    const timingScore = calculateTimingScore(
      item.firstAnomalyTime,
      earliestTime,
      latestTime
    );
    const { upstreamPenalty, abnormalUpstreamServices } =
      getUpstreamAnomalyPenalty(item.service, serviceData);
    const correlatedAlertCount = alertCounts.get(item.service) || 0;
    const correlatedEvidenceScore = maximumAlertCount > 0
      ? correlatedAlertCount / maximumAlertCount
      : 0;
    const score =
      FULL_RCA_WEIGHTS.severity * item.severityScore +
      FULL_RCA_WEIGHTS.timing * timingScore +
      FULL_RCA_WEIGHTS.dependency * dependencyScore +
      FULL_RCA_WEIGHTS.propagationConsistency * propagationConsistencyScore +
      FULL_RCA_WEIGHTS.correlatedEvidence * correlatedEvidenceScore -
      FULL_RCA_WEIGHTS.upstreamPenalty * upstreamPenalty;

    return {
      service: item.service,
      severityScore: item.severityScore,
      timingScore,
      dependencyScore,
      propagationConsistencyScore,
      correlatedEvidenceScore,
      upstreamPenalty,
      score,
      rawSeverity: item.rawSeverity,
      firstAnomalyTime: new Date(item.firstAnomalyTime).toISOString(),
      evidenceCount: item.evidenceCount,
      correlatedAlertCount,
      abnormalUpstreamServices,
      allDependents: dependents,
      abnormalDependents: abnormalDependents.map((dependent) => dependent.service),
      propagatedDependents: propagatedDependents.map((dependent) => dependent.service),
      evidence: item.evidence
    };
  }));

  return {
    method: 'full-rca',
    weights: FULL_RCA_WEIGHTS,
    predictedRootCause: ranking[0]?.service || null,
    ranking
  };
}

module.exports = {
  calculateSeverityRca,
  calculateTimingRca,
  calculateDependencyAwareRca,
  calculateFullRca
};