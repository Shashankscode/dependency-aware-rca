const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { calculatePrediction } = require('./predictions');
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

async function postJson(path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('linear trend forecasts threshold value and crossing time in metric units', () => {
  const start = Date.parse('2026-10-22T00:00:00.000Z');
  const prediction = calculatePrediction({
    runId: 'run-id',
    service: 'api-gateway',
    metric: 'cpu_usage',
    generatedAt: '2026-10-22T00:00:03.000Z',
    telemetry: [20, 30, 40].map((metricValue, index) => ({
      service: 'api-gateway',
      metric_name: 'cpu_usage',
      metric_value: metricValue,
      timestamp: new Date(start + index * 1000).toISOString()
    }))
  });

  assert.equal(prediction.currentValue, 40);
  assert.equal(prediction.threshold, 85);
  assert.equal(prediction.predictedValue, 640);
  assert.equal(prediction.timeToThresholdSeconds, 4.5);
  assert.equal(
    prediction.predictedCrossingTime,
    new Date(start + 6500).toISOString()
  );
  assert.equal(prediction.confidence, 0.3);
  assert.equal(prediction.uncertainty, 0);
  assert.equal(prediction.estimate, true);
});

test('scenario prediction is linked to its run and can be reloaded with filters', async () => {
  await fetch(`${baseUrl}/reset`, { method: 'DELETE' });

  const scenarioResponse = await postJson('/scenarios/CPU_GATEWAY_001/run', {
    startedAt: new Date().toISOString(),
    seed: 21
  });
  assert.equal(scenarioResponse.status, 201);
  const scenarioRun = await scenarioResponse.json();

  const predictionResponse = await postJson('/predictions', {
    runId: scenarioRun.runId,
    service: 'api-gateway',
    metric: 'cpu_usage'
  });
  assert.equal(predictionResponse.status, 201);
  const prediction = await predictionResponse.json();

  assert.equal(prediction.runId, scenarioRun.runId);
  assert.equal(prediction.incidentId, String(scenarioRun.incident.id));
  assert.equal(prediction.currentValue, 95);
  assert.equal(prediction.threshold, 85);
  assert.equal(prediction.timeToThresholdSeconds, 0);
  assert.ok(new Date(prediction.predictedCrossingTime) <= new Date(prediction.generatedAt));
  assert.ok(Number.isFinite(prediction.predictedValue));

  const reloadResponse = await fetch(
    `${baseUrl}/predictions?runId=${scenarioRun.runId}&service=api-gateway&metric=cpu_usage`
  );
  assert.equal(reloadResponse.status, 200);
  const reloaded = await reloadResponse.json();
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].predictionId, prediction.predictionId);

  const invalidResponse = await postJson('/predictions', {
    runId: scenarioRun.runId,
    service: 'api-gateway',
    metric: 'request_rate'
  });
  assert.equal(invalidResponse.status, 400);
});
