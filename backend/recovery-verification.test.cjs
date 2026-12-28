const test = require("node:test");
const assert = require("node:assert/strict");

function verifyRecovery(remediation, recoveryTelemetry) {
  const value = Number(recoveryTelemetry.metric_value);

  const recovered =
    Number.isFinite(value) &&
    Number.isFinite(Number(remediation.recoveryLimit)) &&
    value <= Number(remediation.recoveryLimit);

  return {
    recovered,
    status: recovered ? "recovered" : "not_recovered",
    metric: remediation.targetMetric,
    observedValue: value,
    allowedLimit: remediation.recoveryLimit
  };
}

test("recovery passes when observed latency is within limit", () => {
  const result = verifyRecovery(
    { targetMetric: "latency_ms", recoveryLimit: 500 },
    { metric_value: 150 }
  );

  assert.equal(result.recovered, true);
  assert.equal(result.status, "recovered");
});

test("recovery fails when observed latency exceeds limit", () => {
  const result = verifyRecovery(
    { targetMetric: "latency_ms", recoveryLimit: 500 },
    { metric_value: 650 }
  );

  assert.equal(result.recovered, false);
  assert.equal(result.status, "not_recovered");
});

test("invalid telemetry fails recovery verification", () => {
  const result = verifyRecovery(
    { targetMetric: "latency_ms", recoveryLimit: 500 },
    { metric_value: "not-a-number" }
  );

  assert.equal(result.recovered, false);
  assert.equal(result.status, "not_recovered");
});
