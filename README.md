# Dependency-Aware Anomaly Detection and Root Cause Analysis

## Local setup

### Prerequisites

- Node.js 22 or newer
- PostgreSQL 16 or newer, or Docker Desktop with Compose

### Environment

Copy `backend/.env.example` to `backend/.env` and set:

```text
DATABASE_URL=postgres://postgres:postgres@localhost:5432/aiops
PORT=3001
CORS_ORIGIN=http://localhost:5173
```

### PostgreSQL and migration

Create the database (when PostgreSQL is installed locally):

```bash
createdb aiops
```

The backend runs the idempotent migration in `backend/schema.sql` at startup.
No fake operational data is seeded; reference components, dependencies, and
scenario definitions are synchronized at startup.

Start the services in separate terminals:

```bash
cd backend
npm ci
npm start

cd frontend
npm ci
npm run dev
```

Alternatively, start PostgreSQL, the backend, and the production frontend with:

```bash
docker compose up --build
```

Open `http://localhost:5173` to use the workflow-based dashboard. Its top
navigation separates Overview, Run Experiment, Telemetry & Forecast, Incidents,
RCA & Evaluation, Remediation, and Audit. Scenario runs and repeatable
evaluation batches are configured under Run Experiment; aggregate comparisons
are shown under RCA & Evaluation. Remediation is tested by selecting an
incident, requesting a recommendation, approving it, and executing the
simulated action. `DELETE /api/reset` resets demo operational data.

If `/api/health` reports `503`, verify that PostgreSQL is running, the database
exists, and `DATABASE_URL` is reachable from the backend. Database credentials
and stack traces are not returned to the frontend.

Database initialization retries transient PostgreSQL connection failures before
falling back to degraded mode. `DB_INITIALIZATION_ATTEMPTS` can be set to a
positive integer to adjust the default of three attempts.

A vendor-neutral AIOps prototype for telemetry monitoring, anomaly detection,
alert correlation, root-cause analysis, service prediction, controlled
remediation, recovery verification, and observability-cost estimation.

## Service-degradation estimates

The dashboard can estimate whether a run's recent telemetry is trending toward a
threshold. It fits an ordinary least-squares line to the latest 10 timestamped
samples for the selected service and metric, extrapolates 60 seconds, and
calculates time-to-threshold when the trend is increasing. If the latest value
already meets or exceeds the threshold, the estimate reports zero seconds and
the latest sample time. Confidence is a heuristic combining the regression
fit and sample count (reported from 0 to 1); uncertainty is the fit RMSE in the
metric's units. These are estimates, not confirmed incidents.

Supported prediction thresholds are CPU 85%, memory 85%, response latency
500 ms, error rate 5%, and packet loss 5%. Error rate's prediction threshold is
specific to this estimator; request-rate telemetry is not currently generated
by the prototype.

- `POST /api/predictions` with `{ "runId": "...", "service": "...", "metric": "..." }`
  creates and stores an estimate.
- `GET /api/predictions` lists estimates and accepts `runId`, `service`,
  `metric`, `from`, `to`, and `limit` filters.

When PostgreSQL is configured, estimates are persisted with their scenario run
and associated incident ID. In-memory mode keeps them available until reset or
server restart.

## Approval-based simulated remediation

Remediation recommendations use the scenario's existing simulator recovery
profile; they never call real infrastructure. Creating a recommendation moves
it to `pending_approval`. An operator must approve it before simulated
execution. Execution generates post-action telemetry, checks that the value is
within the metric's normal limit and has improved when the pre-action value was
over that limit, then marks the incident resolved only when verification
succeeds. Rejected or unverified actions do not resolve the incident.

- `POST /api/incidents/:incidentId/remediation/recommend` creates a
  recommendation and requests approval.
- `GET /api/incidents/:incidentId/remediation` returns the recommendation,
  audit history, and incident snapshot.
- `POST /api/remediations/:remediationId/approve` and
  `POST /api/remediations/:remediationId/reject` record the operator decision.
- `POST /api/remediations/:remediationId/execute` generates simulated recovery
  telemetry and verifies the result; it returns `409` unless status is
  `approved`.
- `GET /api/remediations` lists records and accepts `incidentId`, `status`,
  `from`, `to`, and `limit` filters.

The status flow is `pending_approval` → `approved` → `executing` →
`completed` or `failed`; `pending_approval` may instead transition to
`rejected`. Recommendation, approval/rejection, execution, and recovery
verification are recorded in the audit history. PostgreSQL stores remediation
records and audit entries with the scenario run; in-memory mode retains them
until reset or server restart.

## Operational audit history

The append-only audit log records scenario run creation/completion/failure,
incident creation, RCA ranking generation, and remediation recommendation,
approval/rejection, execution, completion/failure, and recovery verification.
Entries capture actor, entity identifiers, optional before/after state, reason,
and event metadata. Audit records are written only by internal server
operations; the API exposes read access, not arbitrary audit creation or
editing.

- `GET /api/audit` accepts `incidentId`, `runId`, `remediationId`, `actionType`,
  `from`, `to`, `limit`, and `offset`.
- Responses contain `{ "entries": [], "limit": 50, "offset": 0, "hasMore": false }`.

The dashboard's Audit view shows a filterable system-wide audit history;
Remediation also shows audit entries related to the selected incident.

## Dashboard navigation

- **Overview** summarizes incident counts, the latest run, detector, RCA
  hypothesis, available service health, and shortcuts to common workflows.
- **Run Experiment** groups scenario and detector controls, seed and repeatable
  evaluation settings, run history, and alert-correlation settings.
- **Telemetry & Forecast** provides run/service/metric selectors, a
  detector-marked telemetry chart, and estimates that are explicitly not
  confirmed incidents.
- **Incidents** keeps the filtered investigation queue, selected incident,
  linked evidence, correlation context, and dependency map together.
- **RCA & Evaluation** separates per-run detector results and RCA hypotheses
  from aggregate detector, RCA-variant, and correlation comparisons.
- **Remediation** contains approval-based simulated actions and recovery
  verification; it does not change real infrastructure.
- **Audit** provides date/action filters and the immutable operational record.

## Dashboard visual analytics

The dashboard uses the already-installed Recharts package; no chart dependency
or chart-specific API was added.

- The telemetry trend uses the selected run's persisted telemetry records,
  grouped by the chosen service and metric. Detector anomaly flags from the
  threshold, Z-score, and Isolation Forest results are overlaid on the series.
  Samples without a valid timestamp or numeric value are omitted and counted.
- Detector evaluation charts compare aggregate precision, recall, and F1 by
  detector. RCA ablation charts show Top-1 accuracy, Top-3 accuracy, and mean
  reciprocal rank by RCA variant for the selected detector.
- Alert-correlation charts compare raw alert and grouped-incident totals and
  report the aggregate alert-reduction ratio.

Each chart has a corresponding accessible data table. Chart data comes from
existing run details and evaluation aggregate responses; no backend or RCA
scoring behavior is changed.