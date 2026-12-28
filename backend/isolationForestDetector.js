const DEFAULT_TREE_COUNT = 100;
const DEFAULT_MIN_TRAINING_SAMPLES = 4;
const DEFAULT_ANOMALY_THRESHOLD = 0.6;
const DEFAULT_MAX_SAMPLE_SIZE = 128;

function isolationPathCorrection(sampleCount) {
  if (sampleCount <= 1) {
    return 0;
  }

  let harmonicNumber = 0;
  for (let index = 1; index < sampleCount; index += 1) {
    harmonicNumber += 1 / index;
  }

  return 2 * harmonicNumber - (2 * (sampleCount - 1)) / sampleCount;
}

function buildIsolationTree(values, depth, maxDepth, random) {
  if (values.length <= 1 || depth >= maxDepth) {
    return { leaf: true, size: values.length };
  }

  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  if (minimum === maximum) {
    return { leaf: true, size: values.length };
  }

  const split = minimum + random() * (maximum - minimum);
  const leftValues = values.filter((value) => value < split);
  const rightValues = values.filter((value) => value >= split);
  if (leftValues.length === 0 || rightValues.length === 0) {
    return { leaf: true, size: values.length };
  }

  return {
    leaf: false,
    split,
    left: buildIsolationTree(leftValues, depth + 1, maxDepth, random),
    right: buildIsolationTree(rightValues, depth + 1, maxDepth, random)
  };
}

function sampleValues(values, sampleSize, random) {
  const sample = [...values];
  for (let index = sample.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [sample[index], sample[swapIndex]] = [sample[swapIndex], sample[index]];
  }
  return sample.slice(0, sampleSize);
}

function isolationPathLength(value, node, depth = 0) {
  if (node.leaf) {
    return depth + isolationPathCorrection(node.size);
  }

  return value < node.split
    ? isolationPathLength(value, node.left, depth + 1)
    : isolationPathLength(value, node.right, depth + 1);
}

function createForest(values, treeCount, maxSampleSize, random) {
  const sampleSize = Math.min(values.length, maxSampleSize);
  const maxDepth = Math.ceil(Math.log2(sampleSize));
  const trees = Array.from({ length: treeCount }, () => {
    const sample = sampleValues(values, sampleSize, random);
    return buildIsolationTree(sample, 0, maxDepth, random);
  });

  return { trees, sampleSize };
}

function scoreWithForest(value, forest) {
  if (forest.sampleSize <= 1) {
    return 0;
  }

  const averagePathLength = forest.trees.reduce(
    (sum, tree) => sum + isolationPathLength(value, tree),
    0
  ) / forest.trees.length;

  return 2 ** (
    -averagePathLength / isolationPathCorrection(forest.sampleSize)
  );
}

function isolationForestSeverity(score, isAnomaly) {
  if (!isAnomaly) {
    return 'info';
  }

  return score >= 0.75 ? 'critical' : 'warning';
}

function getGroupKey(item) {
  return `${item.service}:${item.metric_name ?? item.metricName ?? 'unknown'}`;
}

function detectIsolationForestAnomalies({
  normalTelemetry,
  generatedTelemetry,
  thresholdTelemetry = [],
  random = Math.random,
  treeCount = DEFAULT_TREE_COUNT,
  minTrainingSamples = DEFAULT_MIN_TRAINING_SAMPLES,
  anomalyThreshold = DEFAULT_ANOMALY_THRESHOLD,
  maxSampleSize = DEFAULT_MAX_SAMPLE_SIZE
}) {
  const baselineGroups = new Map();
  normalTelemetry.forEach((item) => {
    const value = Number(item.metric_value ?? item.metricValue);
    if (!Number.isFinite(value)) {
      return;
    }
    const key = getGroupKey(item);
    const values = baselineGroups.get(key) || [];
    values.push(value);
    baselineGroups.set(key, values);
  });

  const thresholdById = new Map(
    thresholdTelemetry.map((item) => [String(item.id), item])
  );
  const forestByGroup = new Map();
  const warnings = new Set();

  const telemetry = generatedTelemetry.map((item) => {
    const key = getGroupKey(item);
    const baselineValues = baselineGroups.get(key) || [];
    const value = Number(item.metric_value ?? item.metricValue);
    const fallback = thresholdById.get(String(item.id));
    const trained = baselineValues.length >= minTrainingSamples &&
      Number.isFinite(value);

    if (!trained) {
      const reason = `Insufficient normal training data for ${key} (${baselineValues.length}/${minTrainingSamples} samples); threshold fallback used.`;
      warnings.add(reason);
      const isAnomaly = Boolean(fallback?.isAnomaly);
      const score = isAnomaly ? 1 : 0;
      return {
        ...item,
        isolationForestAnomaly: isAnomaly,
        isolationForestScore: score,
        isolationForestSeverity: fallback?.detectedSeverity || 'info',
        isolationForestDetector: 'isolation-forest',
        isolationForestWarning: reason
      };
    }

    if (!forestByGroup.has(key)) {
      const forest = createForest(
        baselineValues,
        treeCount,
        maxSampleSize,
        random
      );
      forestByGroup.set(key, forest);
    }

    const forest = forestByGroup.get(key);
    const score = scoreWithForest(value, forest);
    const isAnomaly = score >= anomalyThreshold;
    return {
      ...item,
      isolationForestAnomaly: isAnomaly,
      isolationForestScore: Number(score.toFixed(6)),
      isolationForestThreshold: anomalyThreshold,
      isolationForestSeverity: isolationForestSeverity(score, isAnomaly),
      isolationForestDetector: 'isolation-forest',
      isolationForestWarning: null
    };
  });

  const generatedRecords = telemetry.filter((item) => !item.isBaseline);
  if (generatedRecords.length > 0 &&
      !generatedRecords.some((item) => item.isolationForestAnomaly)) {
    const fallbackReason = 'Isolation Forest produced no anomaly labels for generated telemetry; fallback candidate selected.';
    const fallbackRecords = generatedRecords.filter((item) =>
      thresholdById.get(String(item.id))?.isAnomaly
    );

    const selectedFallbacks = fallbackRecords.length > 0
      ? fallbackRecords
      : [generatedRecords.reduce((highest, item) =>
          item.isolationForestScore > highest.isolationForestScore
            ? item
            : highest
        )];
    warnings.add(fallbackReason);
    selectedFallbacks.forEach((item) => {
      const fallback = thresholdById.get(String(item.id));
      item.isolationForestAnomaly = true;
      item.isolationForestSeverity = fallback?.detectedSeverity || 'warning';
      item.isolationForestWarning = fallbackReason;
    });
  }

  return {
    telemetry,
    warnings: [...warnings],
    training: {
      algorithm: 'isolation-forest',
      treeCount,
      anomalyThreshold,
      minTrainingSamples,
      trainedGroups: [...baselineGroups.entries()]
        .filter(([, values]) => values.length >= minTrainingSamples)
        .length
    }
  };
}

module.exports = {
  DEFAULT_TREE_COUNT,
  DEFAULT_MIN_TRAINING_SAMPLES,
  DEFAULT_ANOMALY_THRESHOLD,
  isolationPathCorrection,
  detectIsolationForestAnomalies
};