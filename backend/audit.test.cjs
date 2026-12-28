const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const persistence = require('./persistence');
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

test('audit records run, incident, RCA, and remediation lifecycle with filters and paging', async () => {
  await fetch(`${baseUrl}/reset`, { method: 'DELETE' });
  const runResponse = await post('/scenarios/CPU_GATEWAY_001/run', {
    startedAt: new Date().toISOString(),
    seed: 92
  });
  assert.equal(runResponse.status, 201);
  const run = await runResponse.json();
  const incidentId = String(run.incident.id);

  const recommendResponse = await post(
    `/incidents/${incidentId}/remediation/recommend`
  );
  assert.equal(recommendResponse.status, 201);
  const { remediation } = await recommendResponse.json();
  await post(`/remediations/${remediation.remediationId}/approve`);
  const executeResponse = await post(`/remediations/${remediation.remediationId}/execute`);
  assert.equal(executeResponse.status, 200);

  const auditResponse = await fetch(
    `${baseUrl}/audit?incidentId=${incidentId}&limit=2&offset=0`
  );
  assert.equal(auditResponse.status, 200);
  const firstPage = await auditResponse.json();
  assert.equal(firstPage.entries.length, 2);
  assert.equal(firstPage.limit, 2);
  assert.equal(firstPage.offset, 0);
  assert.equal(firstPage.hasMore, true);

  const secondPageResponse = await fetch(
    `${baseUrl}/audit?incidentId=${incidentId}&limit=2&offset=2`
  );
  const secondPage = await secondPageResponse.json();
  assert.equal(secondPage.entries.length, 2);
  assert.notEqual(
    firstPage.entries[0].auditId,
    secondPage.entries[0].auditId
  );

  const allResponse = await fetch(
    `${baseUrl}/audit?incidentId=${incidentId}&limit=50`
  );
  const all = (await allResponse.json()).entries;
  const eventTypes = new Set(all.map((entry) => entry.actionType));
  for (const eventType of [
    'scenario_run_created',
    'scenario_run_completed',
    'incident_created',
    'rca_ranking_generated',
    'remediation_recommended',
    'remediation_approved',
    'remediation_executed',
    'remediation_completed',
    'recovery_verified'
  ]) {
    assert.ok(eventTypes.has(eventType), `missing audit action ${eventType}`);
  }

  const runFilteredResponse = await fetch(
    `${baseUrl}/audit?runId=${run.runId}&actionType=scenario_run_completed&limit=10`
  );
  const runFiltered = (await runFilteredResponse.json()).entries;
  assert.equal(runFiltered.length, 1);
  assert.equal(runFiltered[0].incidentId, incidentId);
  assert.equal(runFiltered[0].runId, run.runId);
  assert.equal(runFiltered[0].actor, 'system');
  assert.equal(runFiltered[0].beforeState.status, 'running');
  assert.equal(runFiltered[0].afterState.status, 'completed');

  const remediationFiltered = await fetch(
    `${baseUrl}/audit?remediationId=${remediation.remediationId}&actionType=remediation_approved`
  );
  assert.equal((await remediationFiltered.json()).entries.length, 1);

  const now = new Date().toISOString();
  const timeFiltered = await fetch(
    `${baseUrl}/audit?incidentId=${incidentId}&from=${encodeURIComponent(now)}&limit=5`
  );
  assert.equal((await timeFiltered.json()).entries.length, 0);

  const arbitraryCreate = await post('/audit', { arbitrary: true });
  assert.equal(arbitraryCreate.status, 405);
});

test('failed scenario pipeline writes a failure audit event', async () => {
  await fetch(`${baseUrl}/reset`, { method: 'DELETE' });
  const saveScenarioRun = persistence.saveScenarioRun;
  persistence.saveScenarioRun = async () => {
    throw new Error('Simulated persistence failure');
  };

  let response;
  try {
    response = await post('/scenarios/CPU_GATEWAY_001/run', {
      startedAt: new Date().toISOString(),
      seed: 93
    });
  } finally {
    persistence.saveScenarioRun = saveScenarioRun;
  }
  assert.equal(response.status, 500);

  const auditResponse = await fetch(
    `${baseUrl}/audit?actionType=scenario_run_failed&limit=10`
  );
  const { entries } = await auditResponse.json();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].afterState.status, 'failed');
  assert.equal(entries[0].reason, 'Simulated persistence failure');
});
