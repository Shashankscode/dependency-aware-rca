const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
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

async function post(path, body = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}

async function runScenario(scenarioId) {
  const response = await post(`/scenarios/${scenarioId}/run`, {
    startedAt: new Date().toISOString(),
    seed: 81
  });
  assert.equal(response.status, 201);
  return response.json();
}

test('simulated remediation requires approval, verifies recovery, and audits transitions', async () => {
  await fetch(`${baseUrl}/reset`, { method: 'DELETE' });
  const run = await runScenario('CPU_GATEWAY_001');
  const incidentId = run.incident.id;

  const recommendationResponse = await post(
    `/incidents/${incidentId}/remediation/recommend`
  );
  assert.equal(recommendationResponse.status, 201);
  const { remediation } = await recommendationResponse.json();
  assert.equal(remediation.incidentId, incidentId);
  assert.equal(remediation.runId, run.runId);
  assert.equal(remediation.status, 'pending_approval');
  assert.ok(remediation.recommendedAction);
  assert.equal(remediation.targetService, 'api-gateway');
  assert.ok(remediation.reason);
  assert.ok(remediation.requestedAt);

  const blockedExecution = await post(
    `/remediations/${remediation.remediationId}/execute`
  );
  assert.equal(blockedExecution.status, 409);
  assert.equal((await blockedExecution.json()).currentStatus, 'pending_approval');

  const approvalResponse = await post(
    `/remediations/${remediation.remediationId}/approve`,
    { operator: 'test operator' }
  );
  assert.equal(approvalResponse.status, 200);
  const approval = await approvalResponse.json();
  assert.equal(approval.remediation.status, 'approved');
  assert.ok(approval.remediation.approvedAt);

  const executionResponse = await post(
    `/remediations/${remediation.remediationId}/execute`
  );
  assert.equal(executionResponse.status, 200);
  const execution = await executionResponse.json();
  assert.equal(execution.remediation.status, 'completed');
  assert.equal(execution.remediation.executionResult.simulated, true);
  assert.equal(execution.recoveryResult.preActionValue, 95);
  assert.equal(execution.recoveryResult.observedValue, 55);
  assert.equal(execution.recoveryResult.allowedLimit, 85);
  assert.equal(execution.recoveryResult.recovered, true);
  assert.ok(execution.remediation.executedAt);
  assert.ok(execution.remediation.recoveryVerifiedAt);
  assert.equal(execution.incident.status, 'resolved');

  const remediationResponse = await fetch(
    `${baseUrl}/incidents/${incidentId}/remediation`
  );
  assert.equal(remediationResponse.status, 200);
  const details = await remediationResponse.json();
  assert.equal(details.remediation.remediationId, remediation.remediationId);
  assert.deepEqual(
    details.auditEntries.map((entry) => entry.action),
    ['recommendation_created', 'approved', 'execution_started', 'execution_completed', 'recovery_verified']
  );

  const filteredResponse = await fetch(
    `${baseUrl}/remediations?incidentId=${incidentId}&status=completed`
  );
  assert.equal(filteredResponse.status, 200);
  const filtered = await filteredResponse.json();
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].remediationId, remediation.remediationId);
});

test('new scenario fault types have working simulated recovery profiles', async () => {
  const profiles = [
    {
      scenarioId: 'AUTH_CPU_CASCADE_001',
      targetService: 'authentication-service',
      targetMetric: 'cpu_usage'
    },
    {
      scenarioId: 'FRONTEND_ERROR_ISOLATED_001',
      targetService: 'frontend',
      targetMetric: 'error_rate'
    },
    {
      scenarioId: 'PAYMENT_LATENCY_CASCADE_001',
      targetService: 'payment-service',
      targetMetric: 'latency_ms'
    },
    {
      scenarioId: 'NETWORK_HIDDEN_LOSS_001',
      targetService: 'network-link',
      targetMetric: 'packet_loss'
    },
    {
      scenarioId: 'ORDER_ERROR_STORM_001',
      targetService: 'order-service',
      targetMetric: 'error_rate'
    }
  ];

  for (const profile of profiles) {
    await fetch(`${baseUrl}/reset`, { method: 'DELETE' });
    const run = await runScenario(profile.scenarioId);
    const recommendationResponse = await post(
      `/incidents/${run.incident.id}/remediation/recommend`
    );
    assert.equal(recommendationResponse.status, 201);
    const { remediation } = await recommendationResponse.json();
    assert.equal(remediation.targetService, profile.targetService);
    assert.equal(remediation.targetMetric, profile.targetMetric);

    const approvalResponse = await post(
      `/remediations/${remediation.remediationId}/approve`
    );
    assert.equal(approvalResponse.status, 200);

    const executionResponse = await post(
      `/remediations/${remediation.remediationId}/execute`
    );
    assert.equal(executionResponse.status, 200);
    const execution = await executionResponse.json();
    assert.equal(execution.remediation.status, 'completed');
    assert.equal(execution.recoveryResult.recovered, true);
  }
});

test('operator rejection is audited and cannot be executed', async () => {
  await fetch(`${baseUrl}/reset`, { method: 'DELETE' });
  const run = await runScenario('MEMORY_ORDER_001');
  const { remediation } = await (await post(
    `/incidents/${run.incident.id}/remediation/recommend`
  )).json();

  const rejectedResponse = await post(
    `/remediations/${remediation.remediationId}/reject`,
    { operator: 'test operator' }
  );
  assert.equal(rejectedResponse.status, 200);
  const rejected = await rejectedResponse.json();
  assert.equal(rejected.remediation.status, 'rejected');

  const executionResponse = await post(
    `/remediations/${remediation.remediationId}/execute`
  );
  assert.equal(executionResponse.status, 409);
  assert.equal((await executionResponse.json()).currentStatus, 'rejected');

  const detailsResponse = await fetch(
    `${baseUrl}/incidents/${run.incident.id}/remediation`
  );
  const details = await detailsResponse.json();
  assert.deepEqual(
    details.auditEntries.map((entry) => entry.action),
    ['recommendation_created', 'rejected']
  );
});
