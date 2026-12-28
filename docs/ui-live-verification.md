# Live UI verification

Verification date: 2026-11-30  
Frontend: `http://localhost:5173`  
Backend: `http://localhost:3001`  
Storage: PostgreSQL in the Docker Compose stack

This report records detailed browser observations and API checks; no screenshots
were saved. The live workflow completed without changing backend behavior.

## Stack and initial health

`docker compose up -d --build` completed successfully. PostgreSQL reported
healthy, `GET /api/health` returned HTTP 200 with
`{"status":"ok","service":"dependency-aware-rca-backend","storage":"postgres","database":"connected"}`,
and the frontend returned HTTP 200.

## Navigation views

The fixed dashboard navigation exposed all seven views:

1. **Overview** — showed 5 total incidents (2 open, 3 resolved), the latest
   completed run, Isolation Forest as the latest detector, Database Service as
   the leading RCA hypothesis, healthy PostgreSQL status, and quick links.
2. **Run Experiment** — kept scenario, detector, seed, and correlation controls
   together; the completed run and its linked incident were visible.
3. **Telemetry & Forecast** — showed run/service/metric selectors, a
   time-series chart with detector markers, and the persisted forecast result.
4. **Incidents** — showed the investigation queue and selected incident,
   linked run/evidence, correlation settings, and dependency context.
5. **RCA & Evaluation** — showed the dependency-aware ranking, the four RCA
   variants, aggregate evaluation charts, and detector comparison results.
6. **Remediation** — showed the selected incident, completed simulated action,
   recovery verification, and its related audit history.
7. **Audit** — showed the system-generated, non-editable global audit history
   with action and date filters.

## Scenario run and incident

From **Run Experiment**, the selected scenario was **Hidden Database Failure
With Severe API Symptoms** (`DATABASE_HIDDEN_CASCADE_001`), the detector was
**Isolation Forest**, and the recorded seed was `20261183`. The scenario
request returned HTTP 201 and created:

- Run `875e326f-fa5c-48d3-ac3f-197cc6d65faa`, status `completed`.
- Incident `2a7eb8a9-e629-4abd-9f0a-bbf52cefbc55`, initially `open` and
  `resolved` after simulated recovery.

The Run Experiment view displayed the scenario, completed status, run ID, and
linked incident. The run detail contained 265 scenario telemetry samples and
four alerts. The persisted run detail later contained 266 telemetry records:
the 265 scenario samples plus one generated recovery sample.

The Incidents view linked the incident to the same run ID and displayed four
evidence items, four raw/grouped alerts, zero duplicates suppressed, a
60-second incident window, a 60-second deduplication window, a 100-alert
grouping limit, and shared dependency paths enabled. The dependency context
contained five edges, including the upstream Database Service connection.
After remediation, the selected incident showed `resolved`.

## Telemetry and forecast

The newly created run was selected with service `api-gateway` and metric
`latency_ms`. The chart loaded 11 valid samples and one detector-flagged point.
The tooltip was observed with:

- Time: Nov 30, 2026, 8:25 PM
- Service: Api Gateway
- Metric: `latency_ms`
- Value and unit: `120.56 ms`
- Detector: Isolation Forest
- Detector status: Not flagged

The forecast request returned HTTP 201 and created prediction
`228fe53c-e733-4f78-9ba1-a0df7e37ecb7`. After backend restart and frontend
refresh, the same saved result appeared after selecting the run, Api Gateway,
and `latency_ms` in the forecast controls:

- Current value: `1434.29 ms`; threshold: `500.00 ms`
- Predicted value in 60 seconds: `2556.27 ms`
- Trend confidence: 98%; fit uncertainty: `56.77 ms`
- Trend method: 10-sample least-squares linear trend
- UI disclaimer: “A forecast is an estimate based on recent telemetry, not a
  confirmed incident.”

The persisted API record labels it “Estimate, not a confirmed incident.”

## RCA and evaluation

The run detail returned five ranked candidates. **Database Service** was
available through upstream dependency expansion and ranked first with a final
score of `0.675` (severity `0.5`, timing `1`, dependency `1`, upstream penalty
`0`, one evidence item). The UI explicitly describes the RCA ranking as a
hypothesis, not a confirmed root cause.

The run comparison displayed all four variants—Severity Only, Severity +
Timing, Severity + Timing + Dependency, and Full-RCA—with Top-1, Top-3,
ground-truth rank, and reciprocal rank. For this run, each showed Top-1 and
Top-3 as yes, ground-truth rank 1, and reciprocal rank 1.

Evaluation `55101425-d059-4a99-9a1a-1422d9a66754` loaded as completed with
63/63 runs. Its aggregate response contained three detector rows and 12 RCA
variant rows (four variants for each of three detectors); aggregate charts and
the detector comparison table rendered.

| Detector | Precision | Recall | F1 |
|---|---:|---:|---:|
| threshold | 1.0000 | 1.0000 | 1.0000 |
| z-score | 1.0000 | 1.0000 | 1.0000 |
| isolation-forest | 0.0827 | 0.6429 | 0.1451 |

Aggregate alert-correlation results reported 63 runs, 238 raw alerts, 63
grouped incidents, and an alert-reduction ratio of `0.7353`.

## Simulated remediation and audit

The Remediation view created recommendation
`1bba5393-55da-48f9-a643-b98f18bd480a` for Database Service:
“Simulate restoring the database connection pool” (confidence `0.675`, shown
as 68%). Approval returned HTTP 200. The operator then confirmed the
simulation; execution returned HTTP 200 and the UI reported
“Simulated action completed; recovery verified.”

Recovery verification showed pre-action latency `655.97 ms`, post-action
latency `150.00 ms`, and a normal threshold of `500.00 ms`. Recovery was
verified, the incident became resolved, and the UI stated that no real
infrastructure is changed.

The remediation audit history contained all five required actions:

| Audit action | Actor |
|---|---|
| remediation recommended | system |
| remediation approved | dashboard operator |
| remediation executed | system |
| remediation completed | system |
| recovery verified | system |

The Audit view worked globally without an incident filter: its request was
`GET /api/audit?limit=50&offset=0` (no `incidentId` parameter). After restart,
the view displayed the new scenario and remediation actions. It explains that
audit entries are system-generated and cannot be edited from the dashboard.

## Backend stop/restart persistence

The backend was stopped with `docker compose stop backend`. The container
reached `exited` state (exit code 137; `OOMKilled` was false), while PostgreSQL
remained healthy and the static frontend continued returning HTTP 200. The
backend health request was unavailable while stopped, as expected.

`docker compose start backend` restarted the service. `GET /api/health` again
returned HTTP 200 with PostgreSQL connected. After refreshing the frontend and
waiting for its initial data load, the same run, telemetry, resolved incident,
five RCA candidates, forecast, completed evaluation, completed remediation,
and audit actions were available.

Post-restart API checks confirmed:

| Record | Persisted result |
|---|---|
| Run | `875e326f-fa5c-48d3-ac3f-197cc6d65faa`, completed |
| Telemetry | 266 records in the run detail, including recovery telemetry |
| Incident | `2a7eb8a9-e629-4abd-9f0a-bbf52cefbc55`, resolved and linked to the run |
| RCA | 5 candidates; Database Service remains rank 1 |
| Forecast | 1 saved prediction, ID `228fe53c-e733-4f78-9ba1-a0df7e37ecb7` |
| Evaluation | `55101425-d059-4a99-9a1a-1422d9a66754`, completed 63/63 |
| Remediation | `1bba5393-55da-48f9-a643-b98f18bd480a`, completed; recovery result and timestamp persisted |
| Audit | All five remediation lifecycle actions persisted |

## Verification notes

- The first post-restart page check was made after four seconds and correctly
  still showed the loading indicator while database-backed requests were
  pending. The complete initial page load took approximately 15.2 seconds;
  it then showed the correct 5/2/3 incident counts. No browser console errors
  or failed API requests were observed in the completed reload.
- Recharts emitted repeated zero-width/zero-height warnings while charts in
  hidden views initialized. The telemetry chart and aggregate charts rendered
  after their views were opened.
- Before a recommendation existed, the expected empty-state request
  `GET /api/incidents/2a7eb8a9-e629-4abd-9f0a-bbf52cefbc55/remediation`
  returned HTTP 404 with
  `{"error":"Remediation has not been recommended for this incident"}`.
  Recommendation, approval, execution, and recovery then succeeded.
- A separate manual probe to the unsupported route
  `GET /api/incidents/2a7eb8a9-e629-4abd-9f0a-bbf52cefbc55` returned HTTP 404
  with `{"error":"Route not found","path":"/api/incidents/2a7eb8a9-e629-4abd-9f0a-bbf52cefbc55"}`.
  This was not a dashboard request; the dashboard incident queue and detail
  loaded from its supported list/read workflows.

Final lint, build, backend test, and Compose validation results are recorded in
[`final-test-results.md`](./final-test-results.md).
