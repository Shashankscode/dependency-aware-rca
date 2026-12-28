# Dependency-Aware Anomaly Detection and Root Cause Analysis

## 1. PROJECT OVERVIEW & SCOPE

### Problem and proposed solution

Dependency-Aware Anomaly Detection and Root Cause Analysis addresses the
diagnostic problem in a service-oriented application where the most visible or
severe symptom may occur downstream from the initiating fault. The project
simulates service telemetry and injected failures, detects anomalous samples,
groups related alerts into incidents, and ranks plausible causes using observed
severity, timing, dependency topology, propagation, and linked alert evidence.

The solution is a browser-based dashboard backed by an Express API and
PostgreSQL. It provides controlled experiment execution, three detector
implementations, four RCA scoring variants, aggregate evaluation, telemetry
forecasting, simulated approval-based remediation, recovery verification, and
system-generated audit records. All operational measurements and recovery
actions are simulated; no real service or infrastructure is changed.

### Objectives

- Represent a service dependency graph and seven repeatable fault scenarios.
- Compare threshold, Z-score, and pure-JavaScript Isolation Forest detection.
- Correlate duplicate and dependency-related alerts while retaining evidence.
- Rank candidate causes separately from detector anomaly results.
- Compare four RCA variants against scenario ground truth.
- Estimate short-term telemetry trends without presenting an estimate as a
  confirmed incident.
- Demonstrate approval-gated simulated recovery and persistent auditability.
- Present these workflows as seven focused dashboard views.

The implementation is a simulator and evaluation prototype, not a production
monitoring agent, general-purpose incident platform, or autonomous
infrastructure controller. Main implementation sources are
[scenarios.js](../backend/scenarios.js),
[topology.js](../backend/topology.js),
[server.js](../backend/server.js), and
[schema.sql](../backend/schema.sql).

### Seven fault-injection scenarios

The “propagation” column lists the configured downstream symptoms after the
ground-truth service. Delays below are the nominal delays; the hidden-cascade
scenario adds seeded jitter.

| Exact ID | Exact name | Ground-truth root cause | Configured propagation |
|---|---|---|---|
| `CPU_GATEWAY_001` | API Gateway CPU Saturation | `api-gateway` | `api-gateway` CPU 95 at 0 s; gateway latency 700 ms at 5 s; `frontend` latency 650 ms at 10 s. |
| `MEMORY_ORDER_001` | Order Service Memory Pressure | `order-service` | Order memory 96 at 0 s and latency 650 ms at 5 s; `authentication-service` latency 560 ms at 10 s; `api-gateway` latency 700 ms at 15 s; `frontend` latency 680 ms at 20 s. |
| `DATABASE_CASCADE_001` | Database Cascading Failure | `database-service` | Database unavailable event and latency 900 ms at 0 s; `order-service` latency 720 ms at 5 s; `authentication-service` latency 620 ms at 10 s; `api-gateway` latency 850 ms at 15 s; `frontend` latency 760 ms at 20 s. |
| `PACKET_LOSS_001` | Network Packet Loss | `network-link` | Network packet loss 12 at 0 s; `api-gateway` latency 760 ms at 8 s; `frontend` latency 690 ms at 15 s. |
| `PAYMENT_CRASH_001` | Payment Service Crash | `payment-service` | Payment `service_crash` event at 0 s; `order-service` error rate 30 at 5 s. |
| `DATABASE_HIDDEN_CASCADE_001` | Hidden Database Failure With Severe API Symptoms | `database-service` | Database connection-pool latency 600 ms at 0 s; `order-service` latency 650 ms at 5 s; `authentication-service` latency 710 ms at 10 s; `api-gateway` latency 1,500 ms at 15 s; `frontend` latency 1,800 ms at 20 s. Generator profile `v1.1` adds 5% background-noise probability, service-specific timing jitter, and severity multipliers. |
| `DATABASE_SIMULTANEOUS_001` | Near-Simultaneous Database Failure With Severe Frontend Symptoms | `database-service` | Database latency 540 ms, order latency 700 ms, authentication latency 850 ms, gateway latency 1,400 ms, and frontend latency 1,800 ms are all injected at 0 s. |

The registry defines each scenario’s fault type, duration, root cause,
telemetry values, and expected propagation. The hidden scenario’s jitter ranges
are database `[-2, 6]`, order `[0, 8]`, authentication `[0, 10]`, gateway
`[0, 12]`, and frontend `[0, 14]` seconds, in addition to the nominal delay.
The source of record is [scenarios.js](../backend/scenarios.js).

## 2. EXACT HARDWARE & SOFTWARE REQUIREMENTS (WITH VERSIONS)

### Hardware

The repository does not specify minimum CPU, memory, disk, or GPU requirements;
none should be claimed as a project requirement without a separate benchmark.
The workspace used for the documented browser work was Windows with Docker
Compose. The stack is CPU-based JavaScript and PostgreSQL; no GPU dependency is
present.

### Runtime and deployment versions

| Component | Project configuration / documented requirement | Observed version or qualification |
|---|---|---|
| Node.js | README requires Node.js 22 or newer; Dockerfiles use floating `node:22-alpine`. | Container Node.js `22.23.5`; host Node.js `24.14.1` in the verification environment. The Docker tag is not pinned to a patch or image digest. |
| React / React DOM | Manifest ranges `^19.2.8`. | Lockfile `19.2.8` for both. |
| Vite | Manifest range `^8.2.0`. | Lockfile `8.2.2`. |
| Express | Manifest range `^5.2.1`. | Lockfile `5.2.1`. |
| PostgreSQL | README requires PostgreSQL 16 or newer; Compose uses floating `postgres:16-alpine`. | Compose container observed as PostgreSQL `16.16`. A separate older local validation document records PostgreSQL 18; that was not the Compose image used for the later live UI verification. |
| Docker Engine / CLI | No project-pinned version. | `29.9.3` in the verification environment. |
| Docker Compose | Compose file has no plugin-version pin. | `v5.7.1` in the verification environment. |
| Nginx | Frontend runtime image is floating `nginx:alpine`. | Observed image version `1.31.10`; not pinned by the Dockerfile. |
| npm | Dockerfiles use `npm ci` and the checked-in lockfiles. | No `engines` declaration pins npm. |

The exact manifests, lockfiles, and image declarations are
[backend/package.json](../backend/package.json),
[backend/package-lock.json](../backend/package-lock.json),
[frontend/package.json](../frontend/package.json),
[frontend/package-lock.json](../frontend/package-lock.json),
[backend/Dockerfile](../backend/Dockerfile),
[frontend/Dockerfile](../frontend/Dockerfile), and
[docker-compose.yml](../docker-compose.yml). Manifest versions are semver
ranges; the lockfile versions are the resolved package versions. Docker base
image tags are family tags rather than immutable digests.

### Direct backend dependencies

| Package | Manifest range | Lockfile version | Role |
|---|---:|---:|---|
| `express` | `^5.2.1` | 5.2.1 | HTTP API |
| `pg` | `^8.23.0` | 8.23.0 | PostgreSQL client/pool |
| `cors` | `^2.8.6` | 2.8.6 | Browser-origin access |
| `dotenv` | `^17.4.2` | 17.4.2 | Local environment configuration |
| `nodemon` (development) | `^3.1.14` | 3.1.14 | Development server restart |

### Direct frontend dependencies and tooling

| Package | Manifest range | Lockfile version | Role |
|---|---:|---:|---|
| `react` | `^19.2.8` | 19.2.8 | UI |
| `react-dom` | `^19.2.8` | 19.2.8 | Browser rendering |
| `recharts` | `^3.10.1` | 3.10.1 | Charts |
| `vite` | `^8.2.0` | 8.2.2 | Development/build tool |
| `@vitejs/plugin-react` | `^6.0.4` | 6.1.0 | React/Vite integration |
| `eslint` | `^10.8.0` | 10.8.1 | Linting |
| `@eslint/js` | `^10.0.1` | 10.0.1 | ESLint base configuration |
| `eslint-plugin-react-hooks` | `^7.1.1` | 7.1.1 | React Hooks lint rules |
| `eslint-plugin-react-refresh` | `^0.5.3` | 0.5.4 | Fast Refresh lint rules |
| `globals` | `^17.7.0` | 17.11.0 | ESLint global definitions |
| `@types/react` | `^19.2.17` | 19.2.18 | React type declarations |
| `@types/react-dom` | `^19.2.3` | 19.2.4 | React DOM type declarations |

No separate TypeScript compiler or React Router dependency is declared.

## 3. USERS, FUNCTIONAL & NON-FUNCTIONAL REQUIREMENTS

### Personas and authorization boundary

The UI supports these operational personas:

| Persona | Work performed |
|---|---|
| Experiment operator | Selects a scenario, detector, seed, and optional batch parameters; reviews the run and its linked incident. |
| Incident analyst | Filters the investigation queue, inspects evidence and dependency context, and compares RCA hypotheses. |
| Remediation operator | Requests a simulated recommendation, approves or rejects it, and reviews execution and recovery verification. |
| Evaluator / researcher | Compares detector metrics, RCA variants, and aggregate experiment results. |
| Auditor / reviewer | Searches system-generated audit history globally or by entity and date. |

These are product personas, not enforced application roles. No login,
authentication, or role-based authorization API is implemented. An operator
name can be supplied for a remediation decision; the server does not validate
that name against an identity provider.

### Backend API inventory

All routes are under `/api`. The scenario-specific remediation routes are the
durable workflow; the three singular `/api/remediation/:id/...` routes are
legacy generic, in-memory incident operations. `POST /api/audit` deliberately
rejects user-authored audit entries.

| Method and route | Purpose |
|---|---|
| `GET /api/health` | Reports health and whether storage is PostgreSQL, memory, connected, or unavailable. Returns 503 when configured PostgreSQL is unavailable; unconfigured memory mode is reported as degraded/available. |
| `GET /api/audit` | Reads newest-first audit entries; supports incident, run, remediation, action type, date, limit, and offset filters. |
| `POST /api/audit` | Returns 405; audit events are written only by internal server operations. |
| `GET /api/correlation/settings` | Reads incident window, deduplication window, alert cap, and dependency-path grouping configuration. |
| `PUT /api/correlation/settings` | Validates and updates those correlation settings in the running process. |
| `GET /api/telemetry` | Reads telemetry; supports run, scenario, service, detector, date, and limit filters. |
| `GET /api/alerts` | Reads merged alert snapshots. |
| `GET /api/incidents` | Reads merged incident snapshots. |
| `GET /api/runs` | Lists scenario runs, newest first; accepts a limit. |
| `GET /api/runs/:runId` | Returns persisted run detail, linked incident/alerts, telemetry, and RCA ranking; validates UUID. |
| `GET /api/predictions` | Lists saved forecasts; accepts run, service, metric, date, and limit filters. |
| `POST /api/predictions` | Calculates and persists a forecast for a run/service/metric; returns 201, 404 for an unknown run, or 422 for insufficient/invalid usable samples. |
| `GET /api/topology` | Returns component and dependency definitions. |
| `GET /api/topology/:componentId/dependents` | Returns all transitive dependents of a known component. |
| `GET /api/scenarios` | Lists scenario IDs, names, roots, fault types, durations, and expected propagation. |
| `GET /api/scenarios/:scenarioId` | Returns a scenario definition or 404. |
| `POST /api/telemetry` | Ingests one manual telemetry record and may create an in-memory threshold alert. This legacy manual path is not the persisted scenario-run pipeline. |
| `PATCH /api/incidents/:id/resolve` | Resolves a legacy numeric incident and its linked open alerts. |
| `POST /api/remediation/:id/request` | Legacy numeric-incident route that requests approval in memory. |
| `POST /api/remediation/:id/approve` | Legacy numeric-incident route that marks an approval in memory. |
| `POST /api/remediation/:id/execute` | Legacy numeric-incident route; after approval, marks a simulated success in memory. |
| `POST /api/scenarios/:scenarioId/run` | Executes a scenario using a chosen detector, optional seed, and optional start time; persists run, telemetry, incident, alerts, RCA, detector evaluation, and audit lifecycle. |
| `POST /api/evaluation/runs` | Submits an asynchronous evaluation batch; responds 202 with batch status/configuration. |
| `POST /api/evaluation/ablation` | Alias for evaluation-batch submission. |
| `GET /api/evaluation/runs` | Lists evaluation batches; accepts a limit. |
| `GET /api/evaluation/runs/:evaluationId` | Reads one evaluation batch and its stored run results. |
| `GET /api/evaluation/ablation/:evaluationId` | Alias for evaluation-batch detail. |
| `GET /api/evaluation/runs/:evaluationId/export` | Exports JSON by default or CSV with `format=csv`. |
| `GET /api/evaluation/ablation/:evaluationId/export` | Alias for evaluation export. |
| `POST /api/incidents/:incidentId/remediation/recommend` | Creates or returns a scenario-profile-based recommendation and records audit data. |
| `GET /api/incidents/:incidentId/remediation` | Returns a recommendation, remediation audit entries, and incident snapshot; 404 until a recommendation exists. |
| `GET /api/remediations` | Lists persisted remediations; supports incident, status, date, and limit filters. |
| `POST /api/remediations/:remediationId/approve` | Records an operator approval from pending approval. |
| `POST /api/remediations/:remediationId/reject` | Records an operator rejection from pending approval. |
| `POST /api/remediations/:remediationId/execute` | Requires approval, generates simulated recovery telemetry, verifies recovery, and resolves the incident only on success. |
| `GET /api/costs/summary` | Returns the existing estimated observability-cost summary. |
| `DELETE /api/reset` | Resets demo operational data; it is destructive to stored demo records. |

The route definitions and validation are in
[server.js](../backend/server.js). Error responses include client errors for
invalid inputs, 404 for missing resources, 409 for invalid remediation
transitions, and 422 for forecast input/data that cannot produce an estimate.

### Non-functional requirements evidenced in code

- **Persistence:** PostgreSQL storage is configured through `pg`; run data,
  telemetry, predictions, remediation records, evaluation batches, and audit
  records survive backend restarts when the Compose volume is retained.
- **Startup and availability:** initialization executes the idempotent
  [schema.sql](../backend/schema.sql); the backend retries transient database
  initialization failures (default three attempts, configurable). Compose
  health-checks PostgreSQL and starts the backend only after it is healthy.
- **Containerization:** the Compose stack separates frontend, backend, and
  database. PostgreSQL uses a named persistent volume; backend pool settings
  are 20 connections and a 15-second acquisition timeout.
- **Reproducibility (partial):** scenario generation and Isolation Forest accept
  a seeded PRNG; evaluation seeds advance from `seedStart` by run order.
  However, `createNormalTelemetry` uses `Math.random()` rather than the run
  seed, and generated IDs are random UUIDs. A seed therefore does not guarantee
  byte-identical complete runs or identical baseline-dependent metrics.
- **Auditability:** system events record actor, entity, status snapshots,
  reason, metadata, and timestamp. The dashboard exposes read/filter/pagination
  access, not create/edit controls.
- **Performance measurement:** detector delay and RCA calculation time are
  measured locally. No response-time service-level objective or production
  latency guarantee is defined; the reported measurements omit network,
  database, and operator time.
- **Input handling:** APIs validate UUIDs, dates, numeric limits, scenario and
  detector identifiers, forecast metrics, evaluation configuration, and
  remediation transitions.
- **Accessibility and responsive UI:** semantic headings/labels, keyboard
  navigation, visible focus styling, chart descriptions and data tables, and
  responsive styles are implemented in
  [App.jsx](../frontend/src/App.jsx),
  [App.css](../frontend/src/App.css), and
  [index.css](../frontend/src/index.css).

No production failover, authentication, deployment hardening, or real-world
load guarantee is evidenced by the repository.

## 4. SYSTEM ARCHITECTURE & TOPOLOGY

### Runtime topology

| Layer | Container/service | Internal port | Host port | Responsibility |
|---|---|---:|---:|---|
| Frontend | `frontend` (Nginx serving Vite build) | 80 | 5173 | Serves the React dashboard. Browser requests target the backend at `localhost:3001`. |
| API | `backend` (Node.js / Express) | 3001 | 3001 | Scenario execution, detection, correlation, RCA, forecasting, evaluation, remediation, persistence, audit. |
| Database | `database` (PostgreSQL) | 5432 | 5432 | Relational and JSONB persistence. Compose database name is the literal `aiops`; backend connects through Compose DNS name `database`. |

Compose creates a default shared network. The PostgreSQL data directory is
backed by the named volume `aiops-postgres`. The frontend build stage uses
Node.js and the runtime stage uses Nginx; the backend image uses Node.js.
The database health check runs `pg_isready` every five seconds, with a
five-second timeout and 20 retries; the backend waits for the database health
condition before starting.
Configuration is in [docker-compose.yml](../docker-compose.yml), the
[backend Dockerfile](../backend/Dockerfile), and the
[frontend Dockerfile](../frontend/Dockerfile).

### Modeled service graph

The dependency records are stored in the dependent-to-dependency direction.
For the requested upstream-to-downstream view, the directed edges are:

```text
Database Service  -> Order Service
Payment Service   -> Order Service
Order Service     -> Authentication Service
Authentication Service -> API Gateway
Network Link      -> API Gateway
API Gateway       -> Frontend
```

The seven modeled nodes are Frontend (`frontend`), API Gateway
(`api-gateway`), Authentication Service (`authentication-service`), Order
Service (`order-service`), Database Service (`database-service`), Network
Link (`network-link`), and Payment Service (`payment-service`). The graph has
six directed dependency edges. See
[topology.js](../backend/topology.js).

### End-to-end data flow

1. **Run configuration:** the dashboard submits a scenario ID, detector, seed,
   and optional start timestamp to `POST /api/scenarios/:scenarioId/run`.
2. **Telemetry creation:** the server creates normal baseline records for each
   configured service/metric and generates the scenario’s fault telemetry.
   The normal baseline has ten samples per service/metric group, timestamped
   from one minute before the run. Fault times and values use the scenario
   generator; the hidden scenario applies seeded jitter and severity scaling.
3. **Detection:** threshold, Z-score, and Isolation Forest results are
   computed. The selected detector’s flags determine which anomaly evidence
   drives the run’s alerts and selected RCA analysis. Ground-truth labels are
   stripped from the RCA input.
4. **Alert correlation:** selected detector evidence is normalized into
   alerts, duplicate signatures are suppressed into occurrences, and
   same-service or topology-related services can be grouped into an open
   incident inside the configured time window and capacity.
5. **RCA:** flagged services are candidates. Direct and indirect upstream
   dependencies up to two graph hops are expanded when generated telemetry
   supplies a supporting sample. The four independent rankings are calculated
   and compared with scenario ground truth for evaluation.
6. **Persistence:** the run result and linked evidence are stored in
   PostgreSQL, with both JSONB snapshots and queryable scalar records.
   Forecasts, evaluation results, remediation state, recovery telemetry, and
   audit entries are stored through their respective persistence operations.
7. **Forecast (optional):** a user selects a persisted run, service, and
   metric; the API fits a 60-second trend estimate from recent samples and
   persists it.
8. **Remediation (optional):** a user requests the scenario’s simulated
   recommendation, approves or rejects it, and may execute it only after
   approval. Execution creates post-action telemetry and verifies recovery.
9. **Audit:** internal operations append events; the dashboard queries the
   global log or filters it by entity, action, and date.

The run orchestration is in [server.js](../backend/server.js);
PostgreSQL transactions and serialization are in
[persistence.js](../backend/persistence.js).

## 5. DATABASE DESIGN (ER & SCHEMA)

There is one SQL schema file and no separate numbered migration directory.
`schema.sql` uses `CREATE TABLE IF NOT EXISTS`, indexes, and an idempotent
`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`; backend initialization executes it
at startup. The schema contains **18 tables**. `PK` denotes primary key, `FK`
foreign key, `NN` not null, and `UQ` unique. Unmarked columns are nullable.

### Tables and columns

1. **`scenario_runs`**
   - `run_id UUID PK`; `scenario_id TEXT NN`; `scenario_name TEXT NN`;
     `detector TEXT NN`; `seed DOUBLE PRECISION NN`;
     `started_at TIMESTAMPTZ NN`; `completed_at TIMESTAMPTZ NN`;
     `incident_id TEXT`; `ground_truth_root_cause TEXT`; `status TEXT NN`;
     `result JSONB NN`; `incident JSONB`; `alerts JSONB NN DEFAULT '[]'`.

2. **`scenario_run_telemetry`**
   - `telemetry_id TEXT PK`; `run_id UUID NN FK → scenario_runs.run_id ON
     DELETE CASCADE`; `scenario_id TEXT NN`; `incident_id TEXT`;
     `service TEXT NN`; `metric_name TEXT`; `metric_value DOUBLE PRECISION`;
     `observed_at TIMESTAMPTZ NN`; `severity TEXT`; `detector TEXT`;
     `is_baseline BOOLEAN NN DEFAULT FALSE`; `is_anomaly BOOLEAN`;
     `anomaly_score DOUBLE PRECISION`;
     `isolation_forest_anomaly BOOLEAN`;
     `isolation_forest_score DOUBLE PRECISION`;
     `isolation_forest_severity TEXT`; `record JSONB NN`.

3. **`service_degradation_predictions`**
   - `prediction_id UUID PK`; `run_id UUID NN FK → scenario_runs.run_id ON
     DELETE CASCADE`; `incident_id TEXT`; `service TEXT NN`; `metric TEXT NN`;
     `generated_at TIMESTAMPTZ NN`; `record JSONB NN`.

4. **`incident_remediations`**
   - `remediation_id UUID PK`; `incident_id TEXT NN UQ`; `run_id UUID NN FK →
     scenario_runs.run_id ON DELETE CASCADE`; `status TEXT NN`;
     `requested_at TIMESTAMPTZ NN`; `updated_at TIMESTAMPTZ NN`;
     `record JSONB NN`.

5. **`remediation_audit_entries`**
   - `audit_id UUID PK`; `remediation_id UUID NN FK →
     incident_remediations.remediation_id ON DELETE CASCADE`;
     `incident_id TEXT NN`; `action TEXT NN`; `occurred_at TIMESTAMPTZ NN`;
     `details JSONB NN`.

6. **`audit_logs`**
   - `audit_id UUID PK`; `timestamp TIMESTAMPTZ NN`; `actor TEXT NN`;
     `action_type TEXT NN`; `entity_type TEXT NN`; `entity_id TEXT NN`;
     `incident_id TEXT`; `run_id TEXT`; `remediation_id TEXT`;
     `before_state JSONB`; `after_state JSONB`; `reason TEXT`;
     `metadata JSONB NN DEFAULT '{}'`.

7. **`evaluation_batches`**
   - `evaluation_id UUID PK`; `status TEXT NN`; `config JSONB NN`;
     `total_runs INTEGER NN`; `completed_runs INTEGER NN DEFAULT 0`;
     `created_at TIMESTAMPTZ NN`; `started_at TIMESTAMPTZ`;
     `completed_at TIMESTAMPTZ`; `error TEXT`; `summary JSONB NN`.

8. **`evaluation_run_results`**
   - `id BIGSERIAL PK`; `evaluation_id UUID NN FK →
     evaluation_batches.evaluation_id ON DELETE CASCADE`;
     `scenario_id TEXT NN`; `detector TEXT NN`; `repetition INTEGER NN`;
     `seed BIGINT NN`; `run_id UUID NN FK → scenario_runs.run_id ON DELETE
     CASCADE`; `started_at TIMESTAMPTZ NN`; `completed_at TIMESTAMPTZ NN`;
     `ground_truth TEXT NN`; `detector_result JSONB NN`;
     `rca_rankings JSONB NN`; `metrics JSONB NN`;
     `alert_metrics JSONB NN`; `run_result JSONB NN`.
   - Additional constraint: `UNIQUE (evaluation_id, scenario_id, detector,
     repetition)`.

9. **`components`**
   - `component_id TEXT PK`; `name TEXT NN`; `component_type TEXT`;
     `metadata JSONB NN DEFAULT '{}'`.

10. **`dependencies`**
    - `source_component_id TEXT NN FK → components.component_id ON DELETE
      CASCADE`; `target_component_id TEXT NN FK → components.component_id ON
      DELETE CASCADE`; `metadata JSONB NN DEFAULT '{}'`.
    - Composite primary key: `(source_component_id, target_component_id)`.

11. **`scenarios`**
    - `scenario_id TEXT PK`; `name TEXT NN`; `definition JSONB NN`;
      `updated_at TIMESTAMPTZ NN DEFAULT now()`.

12. **`telemetry`**
    - `telemetry_id TEXT PK`; `run_id UUID NN FK → scenario_runs.run_id ON
      DELETE CASCADE`; `observed_at TIMESTAMPTZ NN`; `service TEXT NN`;
      `detector TEXT`; `record JSONB NN`.

13. **`alerts`**
    - `alert_id TEXT PK`; `run_id UUID FK → scenario_runs.run_id ON DELETE
      CASCADE`; `incident_id TEXT`; `observed_at TIMESTAMPTZ`; `service TEXT`;
      `severity TEXT`; `record JSONB NN`.

14. **`incidents`**
    - `incident_id TEXT PK`; `run_id UUID FK → scenario_runs.run_id ON DELETE
      CASCADE`; `created_at TIMESTAMPTZ NN`; `status TEXT`;
      `record JSONB NN`.

15. **`predictions`**
    - `prediction_id UUID PK`; `run_id UUID NN FK → scenario_runs.run_id ON
      DELETE CASCADE`; `created_at TIMESTAMPTZ NN`; `record JSONB NN`.

16. **`remediations`**
    - `remediation_id UUID PK`; `incident_id TEXT NN`;
      `run_id UUID NN FK → scenario_runs.run_id ON DELETE CASCADE`;
      `status TEXT NN`; `updated_at TIMESTAMPTZ NN`; `record JSONB NN`.

17. **`evaluation_runs`**
    - `evaluation_run_id UUID PK`; `status TEXT NN`;
      `created_at TIMESTAMPTZ NN`; `record JSONB NN`.

18. **`evaluation_results`**
    - `evaluation_result_id BIGSERIAL PK`;
      `evaluation_run_id UUID NN FK → evaluation_runs.evaluation_run_id ON
      DELETE CASCADE`; `run_id UUID FK → scenario_runs.run_id ON DELETE
      CASCADE`; `created_at TIMESTAMPTZ NN`; `record JSONB NN`.

### Relationships and schema interpretation

- `scenario_runs` is the parent for run telemetry, predictions, remediation
  records, and evaluation run results; the listed run foreign keys cascade on
  deletion.
- A run has two telemetry representations: detailed
  `scenario_run_telemetry` and the resource-style `telemetry` table. Persistence
  writes both for scenario-run telemetry.
- `components` has a self-referential graph through `dependencies`; each edge
  references two components and the two IDs form its composite key.
- `incident_remediations` has a unique `incident_id`, giving one current
  scenario-remediation record per incident. Its audit entries cascade from the
  remediation.
- `evaluation_batches` owns `evaluation_run_results`; each result also
  references the scenario run it evaluates. The alternate `evaluation_runs`
  and `evaluation_results` tables are also present and written by the
  persistence compatibility path.
- `scenario_runs`, `telemetry`, `alerts`, `incidents`, predictions,
  remediation, and evaluation records retain JSONB API snapshots in addition
  to selected scalar columns.
- Several `incident_id` columns are plain `TEXT`, not foreign keys; the
  schema does not declare an `incidents`-table FK for these fields.

The DDL and supporting indexes are in
[schema.sql](../backend/schema.sql); persistence writes are in
[persistence.js](../backend/persistence.js).

## 6. CORE ALGORITHMS, FORMULAS & PSEUDOCODE

### a. Threshold Detector

Rules in [anomalyDetector.js](../backend/anomalyDetector.js):

| Metric | Warning threshold | Critical threshold |
|---|---:|---:|
| `cpu_usage` | 75 | 90 |
| `memory_usage` | 75 | 90 |
| `latency_ms` | 500 ms | 800 ms |
| `error_rate` | 5 | 20 |
| `packet_loss` | 3 | 8 |
| `database_unavailable` | 1 | 1 |
| `service_crash` | 1 | 1 |

For recognized metrics, severity is critical when `value >= critical`,
warning when `value >= warning`, otherwise info. Unknown metrics are info.
Anomaly is `severity != info`. Severity score is 1 for critical, 0.6 for
warning, and 0 for info.

```text
for each telemetry item:
    rule = rules[item.metric]
    if no rule: severity = info
    else if value >= rule.critical: severity = critical
    else if value >= rule.warning: severity = warning
    else: severity = info
    anomaly = severity != info
```

### b. Z-Score Detector

In [zScoreDetector.js](../backend/zScoreDetector.js), baseline values are
grouped by `service:metric`. Mean and population standard deviation are
calculated for each group:

```text
mean = sum(x_i) / n
population_sd = sqrt(sum((x_i - mean)^2) / n)
z = abs((x - mean) / population_sd)
```

If standard deviation is zero, `z = 0` when the value equals the mean and
`z = 10` otherwise. Severity is critical for `z >= 4`, warning for `z >= 2`,
and info otherwise. `service_crash` and `database_unavailable` values at least
1 are directly flagged critical without statistical comparison. Missing
baseline groups use mean 0, deviation 0, sample count 0, which means a
nonzero non-event value gets the zero-deviation fallback score 10.

```text
build baseline statistics for each service/metric
for each candidate:
    if metric is explicit crash/unavailable and value >= 1:
        mark critical anomaly
    else:
        calculate absolute z from baseline
        flag warning at 2; critical at 4
```

### c. Pure-JavaScript Isolation Forest Detector

The implementation is in
[isolationForestDetector.js](../backend/isolationForestDetector.js). It is
univariate and trains separately for each service/metric on normal baseline
values. Defaults are 100 trees, minimum 4 training values, anomaly threshold
0.6, and maximum sample size 128. Each tree uses a random split between the
minimum and maximum, recursively partitions at `value < split` versus
`value >= split`, and stops at one value, equal values, an empty partition, or
`ceil(log2(sampleSize))` depth.

Mean path length is adjusted at leaves by:

```text
c(n) = 2 * H(n - 1) - 2 * (n - 1) / n
H(k) = sum(1 / i), i = 1..k
```

The anomaly score is:

```text
s(x, n) = 2 ^ (-average_path_length(x) / c(n))
```

Values with score `>= 0.6` are flagged; flagged scores `>= 0.75` are critical,
otherwise warning. If normal training data is below four samples, the
threshold detector's label is used. If no generated record is flagged by the
forest, the detector selects all threshold-flagged generated records; if there
are none, it flags the generated record with the highest score. These fallback
cases are returned as warnings. In scenario execution, the seeded PRNG is
passed to the detector; its standalone default is `Math.random`.

### d. Alert Grouping & Duplicate Suppression

Defaults in [alertCorrelation.js](../backend/alertCorrelation.js):
60-second incident window, 60-second deduplication window, maximum 100
grouped alerts per incident, and dependency-path grouping enabled. Settings
can be changed through the correlation-settings API.

The duplicate signature is exact service + alert type + metric name. A
duplicate is eligible only when the existing alert and its incident are open
and timestamps are within the deduplication window. Repeated raw evidence
increments `occurrenceCount`, updates last-seen/latest values, and is retained
in evidence rather than discarded.

For a nonduplicate, the service searches open incidents with capacity. An
incident correlates when a linked alert is from the same service or a
topology-related service and falls within the incident window. Dependency
relation tests both directions through transitive dependents. A preferred
scenario incident is used when eligible; otherwise a new incident is created.
If the group is at capacity, a new incident can be created. Each raw record
increments raw count; grouped count is the number of unique alert IDs; duplicate
suppressed count increments only for duplicate occurrences.

```text
normalize the incoming record
if matching open alert has same service/type/metric within dedup window:
    append evidence; increment occurrence count; update last seen/value
    attach evidence to its incident; increment raw and suppressed counts
else:
    find an open, under-capacity incident within incident window:
        same service, or topology-related service if enabled
    prefer the run's incident if eligible; otherwise create incident
    create one grouped alert; retain the raw record as evidence
return alert and incident
```

For scenario evaluation, raw alert count is the run's selected-detector RCA
telemetry count. Grouped incident count is the number of distinct incident IDs
for that run's alerts. The ratio is `1 - groupedIncidentCount / rawAlertCount`
(zero when raw count is zero). The experiment report cautions this is not a
production page-volume measure.

### e. Four RCA variants

RCA logic lives in [rca.js](../backend/rca.js); candidate selection and
dependency expansion are in [server.js](../backend/server.js).

#### Candidate generation and feature definitions

- Start with services flagged by the selected detector.
- Expand upstream dependencies one or two graph hops from those services.
- For an expanded service, add a candidate only if generated telemetry contains
  a finite, timestamped supporting sample. It is marked
  `isDependencyCandidate: true` and `isAnomaly: false`; it is not claimed to
  have been detector-flagged.
- Ground-truth and injected-fault tags are stripped from the RCA telemetry.
- A service's raw severity is its maximum item severity, preferring numeric
  `zScore`, then `detectedSeverityScore`, then `anomalyScore`, then numeric
  `severity`, and finally label values info `0.25`, warning `0.50`, critical
  `1.00`. Severity is normalized against the maximum raw severity, with the
  maximum at least 1.
- Timing score `T = clamp(1 - (candidateFirst - earliestFirst) /
  max(latestFirst - earliestFirst, 1), 0, 1)`.
- Dependency score `D` is the count of anomalous transitive dependents whose
  first anomaly time is greater than or equal to the candidate time, divided
  by all transitive dependents. If there are no dependents, `D = 0`.
- Upstream penalty `U` is binary: 1 if any anomalous upstream dependency
  starts at or before the candidate; otherwise 0.
- Full-RCA propagation consistency `P` is strictly-later anomalous dependents
  divided by all anomalous transitive dependents; zero when there are none.
- Correlated evidence `E` is the number of distinct linked alert IDs whose
  evidence is for the candidate service, divided by the maximum such count
  across candidate services; zero if no linked alert count exists.

#### Formulas

| Variant | Exact formula |
|---|---|
| Severity Only (`severity-only`) | `score = S` |
| Severity + Timing (`severity-plus-timing`) | `score = 0.50*S + 0.50*T` |
| Severity + Timing + Dependency (`severity-timing-dependency`) | `score = 0.25*S + 0.25*T + 0.30*D - 0.40*U` |
| Full-RCA (`full-rca`) | `score = 0.20*S + 0.20*T + 0.25*D + 0.20*P + 0.15*E - 0.40*U` |

Candidates sort by score descending, then first anomaly time ascending, then
upstream penalty ascending, then service name lexicographically ascending.
Ranks are one-based; the top-ranked service is the predicted root-cause
hypothesis. Scores are hypotheses, not confirmed causes. Evaluation computes
Top-1 correctness, whether ground truth is in the first three, ground-truth
rank, and reciprocal rank `1/rank` (zero when absent).

### f. Time-series Forecasting (`/api/predictions`)

The forecast in [predictions.js](../backend/predictions.js) supports CPU and
memory (threshold 85%), latency (500 ms), error rate (5%), and packet loss
(5%). It filters to the chosen run/service/metric, valid numeric values and
valid timestamps, sorts ascending, and uses the latest at most ten samples.
At least two samples with distinct timestamps are required.

For timestamps `t_i` in milliseconds and values `y_i`, it calculates ordinary
least-squares slope and intercept:

```text
b = sum((t_i - mean(t)) * (y_i - mean(y))) / sum((t_i - mean(t))^2)
a = mean(y) - b * mean(t)
prediction(t) = a + b*t
predictedValue = latestValue + b*60,000
RMSE = sqrt(SSE / n)
fit = 1 - SSE/SST                     (clamped to at least 0)
confidence = fit * min(n / 10, 1)     (rounded to 3 decimals)
```

For a flat series, fit is 1 when residual error is zero and 0 otherwise.
Uncertainty is RMSE in the metric's units. If the current value already meets
the threshold, time-to-threshold is zero and crossing time is the latest
sample time. Otherwise, a positive slope yields
`(threshold-currentValue)/slope/1000` seconds; a nonpositive slope yields no
crossing estimate. The horizon is 60 seconds. The API persists the result and
labels it “Estimate, not a confirmed incident.”

### g. Remediation Recommendation, Approval, Execution & Recovery Verification

Recommendations use the scenario's configured simulated profile in
[server.js](../backend/server.js):

| Fault type | Simulated action | Metric | Recovery value | Allowed limit | Target service |
|---|---|---|---:|---:|---|
| `cpu_saturation` | Scale API Gateway | `cpu_usage` | 55 | 85 | `api-gateway` |
| `memory_pressure` | Restart Order Service | `memory_usage` | 55 | 85 | `order-service` |
| `database_slowdown` | Restore database availability and normal latency | `latency_ms` | 150 | 500 | `database-service` |
| `packet_loss` | Restore network link | `packet_loss` | 0.5 | 5 | `network-link` |
| `service_crash` | Restart Payment Service | `service_crash` | 0 | 0 | `payment-service` |
| `database_connection_exhaustion` | Restore database connection pool | `latency_ms` | 150 | 500 | `database-service` |

The recommendation confidence is the matching dependency-aware candidate score
clamped to `[0,1]`, or `0.5` if no matching candidate score is available. The
state machine is `pending_approval` → `approved` or `rejected`; only approved
records can enter `executing`, then `completed` or `failed`.

```text
recommend:
    load scenario recovery profile; create pending_approval record
    store profile, RCA-based confidence, reason and audit entry
operator decision:
    require pending_approval; set approved or rejected; record actor/time
execute:
    require approved
    read latest non-recovery sample for target service/metric as pre-value
    generate profile's post-action telemetry (simulation only)
    withinLimit = finite(postValue) AND postValue <= recoveryLimit
    improved = pre-value unavailable OR preValue <= limit OR postValue < preValue
    recovered = withinLimit AND improved
    if recovered:
        mark completed; resolve incident and linked open alerts
    else:
        mark failed; leave incident open
    persist remediation, audit entries, incident and recovery telemetry
```

Internal remediation audit actions are recommendation created, approved or
rejected, execution started, execution completed, and recovery verified. The
global audit records corresponding recommendation, approval/rejection,
execution, completion/failure, and recovery-verification actions. No real
infrastructure operation is called.

## 7. FRONTEND UI MODULES (FOR SCREENSHOTS & DEMO)

The React application uses client-side view switching in
[App.jsx](../frontend/src/App.jsx), not React Router. The fixed primary
navigation exposes the following views, each with a page title and a short
explanation:

| View | Panels, controls, tables, and charts |
|---|---|
| **Overview** | Concise total/open/resolved incident counts; latest run, detector, and RCA hypothesis; service/database health when available; quick links to Incidents, Run Experiment, and Remediation. Detailed histories are excluded from this summary. |
| **Run Experiment** | Scenario and detector selectors, seed, evaluation repetitions/starting seed and RCA variants where configured, run action, latest-run summary and linked incident, run history, evaluation-batch history/progress, and correlation settings (incident window, deduplication window, max alerts, dependency-path grouping). |
| **Telemetry & Forecast** | Run/service/metric selectors; timestamped telemetry line chart with detector-flagged markers and a custom tooltip; accessible corresponding data table; latest-run summary; forecast action/result, threshold, confidence, uncertainty, and explicit estimate disclaimer. |
| **Incidents** | Investigation queue and filters for status, severity, scenario, detector, service, date range and sorting; selected incident detail; incident/run links; evidence timeline; raw/grouped/duplicate counts; correlation settings; dependency map/service-graph context; navigation to RCA & Evaluation and Remediation. |
| **RCA & Evaluation** | Selected run/incident; dependency-aware candidate list with score-component breakdown; explicit hypothesis disclaimer; per-run comparison for four RCA variants with Top-1, Top-3, ground-truth rank and reciprocal rank; detector evaluation and aggregate evaluation results; detector, RCA-variant and alert-correlation charts with accessible data tables. |
| **Remediation** | Selected incident; recommendation details and current state; request, approve, reject and execute controls; simulated-execution and recovery verification status; incident-resolution result; remediation-related audit entries. The page states actions are simulated and real infrastructure is unchanged. |
| **Audit** | Global audit list without requiring incident selection; action/date filters, pagination, actor/entity/status snapshots/reason/timestamp; explanation that entries are system-generated and cannot be edited from the dashboard. |

Aggregate detector charts compare precision, recall and F1. RCA charts compare
Top-1, Top-3 and mean reciprocal rank by variant. Alert-correlation charts
compare raw alerts and grouped incidents and show reduction ratio. The chart
implementation and accessible labels/tables are documented in
[chartComponents.jsx](../frontend/src/chartComponents.jsx),
[App.jsx](../frontend/src/App.jsx), and
[README.md](../README.md). Responsive layout and focus styles are in
[App.css](../frontend/src/App.css) and
[index.css](../frontend/src/index.css).

## 8. TESTING & EXPERIMENTAL RESULTS

### Automated backend tests: 44 total

The backend runs Node's built-in test runner (`node --test`). The five test
files contain 44 passing tests: 14 standalone tests plus 21 nested scenario /
detector cases in `alert-correlation.test.cjs`, and 9 tests in the other four
files.

#### `alert-correlation.test.cjs` — 35 tests

Thirteen standalone cases verify:

1. Duplicate telemetry increments one alert's occurrence count and retains
   evidence.
2. Correlation settings control dependency grouping and alert caps without
   dropping evidence.
3. Full-RCA scores propagation and distinct linked alert evidence.
4. Related scenario alerts share one incident with linked alert evidence.
5. Unrelated services in the same time window get separate incidents.
6. Resolving a correlated incident resolves linked alerts.
7. Scenario alerts outside the correlation window create a new incident.
8. Alert evidence preserves the original telemetry payload.
9. Run history exposes detail and filtered telemetry.
10. Later correlated alerts do not mutate an earlier run-detail snapshot.
11. Evaluation batches aggregate stored runs and export CSV and JSON.
12. Evaluation validation rejects unsupported scenarios and detectors.
13. Run and telemetry query inputs return clear client errors.

The fourteenth top-level test is a scenario-matrix parent that executes the
following 21 nested cases. Each pair verifies detector outputs, alerts,
incident evidence, all four RCA rankings, evaluation results, and filtered
persisted telemetry:

| Scenario | Detectors exercised |
|---|---|
| `CPU_GATEWAY_001` | threshold; z-score; isolation-forest |
| `MEMORY_ORDER_001` | threshold; z-score; isolation-forest |
| `DATABASE_CASCADE_001` | threshold; z-score; isolation-forest |
| `PACKET_LOSS_001` | threshold; z-score; isolation-forest |
| `PAYMENT_CRASH_001` | threshold; z-score; isolation-forest |
| `DATABASE_HIDDEN_CASCADE_001` | threshold; z-score; isolation-forest |
| `DATABASE_SIMULTANEOUS_001` | threshold; z-score; isolation-forest |

#### Other test files — 9 tests

| Test file | Tests | Verified behavior |
|---|---:|---|
| [audit.test.cjs](../backend/audit.test.cjs) | 2 | Scenario/incident/RCA/remediation lifecycle events, audit filters and pagination, denial of arbitrary audit creation, and a failure audit event when scenario persistence throws. |
| [predictions.test.cjs](../backend/predictions.test.cjs) | 2 | OLS value and crossing-time calculation in metric units; API prediction linkage, persistence/reload filters, and invalid metric rejection. |
| [recovery-verification.test.cjs](../backend/recovery-verification.test.cjs) | 3 | Recovery passes within limit, fails above limit, and fails for invalid telemetry. |
| [remediation.test.cjs](../backend/remediation.test.cjs) | 2 | Approval-gated simulated execution and recovery/audit lifecycle; rejected remediation cannot execute. |

The backend suite's recorded total is 44 passed, 0 failed, 0 skipped:
14 top-level tests in this file (13 standalone plus the matrix parent), 21
nested scenario/detector cases, and 9 tests in the other four files.

#### Manual-test mapping

The older [test-results.md](./test-results.md) contains a ten-row manual
checklist (CPU, memory, latency, packet loss, database failure, duplicate
alert, incident resolution, remediation approval/execution, and cost
calculation), but its Actual Result and Status cells are blank. It is a
checklist, not proof of completed manual outcomes.

| Manual workflow | Automated coverage | Separate recorded browser/live evidence |
|---|---|---|
| Fault injection and anomaly-to-incident flow | 21 scenario/detector cases; correlation and evidence tests | [ui-live-verification.md](./ui-live-verification.md) records the hidden database scenario, run, linked incident, evidence and RCA. |
| Duplicate suppression and dependency grouping | Duplicate telemetry and correlation-settings tests | The live incident records raw/grouped counts, suppressed duplicates, 60-second windows, 100-alert cap and dependency grouping. |
| Incident resolution | Correlated-incident resolution test; successful remediation test | Live remediation verification records the incident changing to resolved. |
| Telemetry and forecasting | Two prediction tests | Live verification records a chart tooltip, forecast creation and reload after restart. |
| RCA and aggregate evaluation | Scenario matrix and evaluation-batch aggregation/export test | Live verification records all four RCA variants, three detector rows and 12 aggregate RCA rows. |
| Approval, rejection, execution and recovery | Two remediation tests plus three recovery-verification tests | Live workflow records approval, simulated execution, recovery values and audit entries. |
| Audit filters and system-generated history | Two audit tests | Live verification confirms global history works without an incident filter and survives restart. |
| Cost calculation | No cost-specific test among the 44 tests reviewed | The old checklist row has no actual result or status; no outcome is asserted here. |

### Experimental results

The detailed source is [experiment-results.md](./experiment-results.md) and
the metric-level source is [final-metrics.csv](../results/final-metrics.csv).
The completed batch is evaluation
`55101425-d059-4a99-9a1a-1422d9a66754`: seven scenarios × three detectors ×
three repetitions = 63 generated runs and 63 persisted evaluation results.
Seeds were `20261130` through `20261192`, assigned from the starting seed plus
zero-based run order. Every run compared the four RCA variants. Metrics below
use 21 runs per detector or detector/variant group.

#### Aggregate detector metrics

Precision, recall, F1 and false-positive rate are macro-averaged from
per-run, telemetry-sample scores. Detection delay is the mean over runs with
measured delay. Alert reduction is pooled as one minus grouped incidents
divided by raw alerts.

| Detector | Precision | Recall | F1 | False-positive rate | Detection delay (s) | Alert reduction |
|---|---:|---:|---:|---:|---:|---:|
| Threshold | 1.000000 | 1.000000 | 1.000000 | 0.000000 | 0.476190 | 0.758621 |
| Z-score | 1.000000 | 1.000000 | 1.000000 | 0.000000 | 0.142857 | 0.758621 |
| Isolation Forest | 0.082748 | 0.642862 | 0.145095 | 0.110243 | 1.000000 | 0.671875 |

#### Aggregate RCA metrics

All accuracy, MRR and diagnosis-latency values are means over 21 run-level
results for the detector/variant combination.

| Detector | RCA variant | Top-1 | Top-3 | MRR | Diagnosis latency (ms) |
|---|---|---:|---:|---:|---:|
| Threshold | Severity Only | 0.714286 | 0.857143 | 0.797619 | 0.163714 |
| Threshold | Severity + Timing | 0.857143 | 0.857143 | 0.892857 | 0.049286 |
| Threshold | Severity + Timing + Dependency | 1.000000 | 1.000000 | 1.000000 | 0.120333 |
| Threshold | Full-RCA | 1.000000 | 1.000000 | 1.000000 | 0.214762 |
| Z-score | Severity Only | 0.476190 | 0.761905 | 0.665873 | 0.118905 |
| Z-score | Severity + Timing | 0.857143 | 0.857143 | 0.888095 | 0.064000 |
| Z-score | Severity + Timing + Dependency | 1.000000 | 1.000000 | 1.000000 | 0.189619 |
| Z-score | Full-RCA | 1.000000 | 1.000000 | 1.000000 | 0.766762 |
| Isolation Forest | Severity Only | 0.857143 | 0.952381 | 0.916667 | 15.287762 |
| Isolation Forest | Severity + Timing | 0.857143 | 0.952381 | 0.916667 | 0.047190 |
| Isolation Forest | Severity + Timing + Dependency | 1.000000 | 1.000000 | 1.000000 | 2.170238 |
| Isolation Forest | Full-RCA | 1.000000 | 1.000000 | 1.000000 | 0.125524 |

The run-level batch reports 238 raw alerts and 63 grouped incidents, a pooled
alert-reduction ratio of `0.7353`; duplicate-counter deltas sum to 218. The
reduction metric is based on the project's selected RCA telemetry and incident
grouping, not production page volume.

#### Focused hidden-database RCA runs

Three additional focused runs used seeds `20261127`, `20261128`, and
`20261129` for threshold, Z-score, and Isolation Forest respectively. Run IDs
were `12a75615-2346-45b7-9b14-bb0c93f0dad0`,
`8e0506b7-3eed-4b47-928e-258cd8e586b5`, and
`4a34a379-92d6-49d1-9472-64a2770ea40d`; they shared incident
`7d07af63-324a-48ba-a741-5e1c0825e3dc`. Database Service was made available
through upstream expansion based on telemetry; it was not inserted into a
ranking by ground truth.

| Detector | Variant | Top-1 hypothesis | Top-three order | Ground-truth rank | Reciprocal rank |
|---|---|---|---|---:|---:|
| Threshold | Severity Only | authentication-service | authentication-service > api-gateway > frontend | 4 | 0.250000 |
| Threshold | Severity + Timing | database-service | database-service > authentication-service > api-gateway | 1 | 1.000000 |
| Threshold | Severity + Timing + Dependency | database-service | database-service > authentication-service > api-gateway | 1 | 1.000000 |
| Threshold | Full-RCA | database-service | database-service > authentication-service > api-gateway | 1 | 1.000000 |
| Z-score | Severity Only | frontend | frontend > api-gateway > authentication-service | 4 | 0.250000 |
| Z-score | Severity + Timing | database-service | database-service > api-gateway > order-service | 1 | 1.000000 |
| Z-score | Severity + Timing + Dependency | database-service | database-service > api-gateway > order-service | 1 | 1.000000 |
| Z-score | Full-RCA | database-service | database-service > api-gateway > order-service | 1 | 1.000000 |
| Isolation Forest | Severity Only | authentication-service | authentication-service > api-gateway > frontend | 4 | 0.250000 |
| Isolation Forest | Severity + Timing | authentication-service | authentication-service > api-gateway > database-service | 3 | 0.333333 |
| Isolation Forest | Severity + Timing + Dependency | database-service | database-service > authentication-service > api-gateway | 1 | 1.000000 |
| Isolation Forest | Full-RCA | database-service | database-service > authentication-service > api-gateway | 1 | 1.000000 |

For this focused batch, dependency-aware and Full-RCA rankings put Database
Service first for all detectors. Severity-only ranks are symptom-led. In the
Isolation Forest timing-only variant, Database Service is third because
Authentication Service and API Gateway have higher timing-variant scores.

### Live UI and persistence verification

The browser report at [ui-live-verification.md](./ui-live-verification.md)
records a separate live scenario run using
`DATABASE_HIDDEN_CASCADE_001`, Isolation Forest, seed `20261183`:

- Run `875e326f-fa5c-48d3-ac3f-197cc6d65faa`, incident
  `2a7eb8a9-e629-4abd-9f0a-bbf52cefbc55`.
- Telemetry chart loaded 11 valid `api-gateway` / `latency_ms` samples and one
  flagged point. The observed tooltip included time, service, metric, value,
  unit, detector, and detector status.
- Forecast `228fe53c-e733-4f78-9ba1-a0df7e37ecb7`: current 1,434.29 ms,
  threshold 500 ms, predicted 2,556.27 ms in 60 seconds, confidence 0.98,
  uncertainty 56.77 ms.
- Database Service appeared through upstream expansion and ranked first at
  0.675. All four variants showed Top-1 and Top-3 success, ground-truth rank 1,
  reciprocal rank 1 for this run.
- Evaluation `55101425-d059-4a99-9a1a-1422d9a66754` loaded at 63/63; its
  aggregate response had three detector rows and 12 detector/variant rows.
- Simulated remediation `1bba5393-55da-48f9-a643-b98f18bd480a` completed;
  latency moved from 655.97 ms to 150 ms against a 500 ms limit. Incident
  became resolved and all five required lifecycle audit actions persisted.
- After backend stop/restart, the same run, 266 telemetry records (including
  recovery telemetry), incident, RCA, forecast, evaluation, remediation, and
  audit actions remained available from PostgreSQL.
- The report describes all seven navigation views. It notes no screenshots
  were saved; the evidence is detailed browser/API observations.

A separate persistence report in
[persistence-verification.md](./persistence-verification.md) records run
`438a8b4b-2a0a-44cb-a6d2-3d79b5c69d77` (`DATABASE_SIMULTANEOUS_001`,
Isolation Forest, seed `20261192`), incident
`4beaf1c9-5566-4756-9f5b-a5c2c3ca18b5`, 265 telemetry records, the same
completed 63-run evaluation, forecast `7a6c9eff-fa41-4623-bb20-83de3d2bca75`
(frontend latency 1,800 current, 3,595.296 predicted, confidence 0.98), a
completed remediation with recovery verified, and five remediation audit
records. The backend exited with code 137 during explicit stop, PostgreSQL
remained healthy, and persisted records were unchanged after restart; graceful
shutdown behavior was not evaluated.

The dedicated [remediation-verification.md](./remediation-verification.md)
records hidden-database run `12a75615-2346-45b7-9b14-bb0c93f0dad0`, incident
`7d07af63-324a-48ba-a741-5e1c0825e3dc`, remediation
`1081d828-9d64-4d8f-b453-37c07f0f7dcb`, recommendation confidence 0.675,
pre-action database latency 643.84 ms, post-action 150 ms, and 500 ms allowed
limit. Recovery passed; the report lists recommendation, approval, execution
start/completion, and recovery verification in the remediation audit trail.

### Validation commands and limits

The latest recorded frontend lint, frontend production build, backend test
suite, and Compose configuration validation all passed:

| Check | Recorded result |
|---|---|
| Frontend `npm run lint` | PASS, no lint diagnostics |
| Frontend `npm run build` | PASS, 592 modules transformed |
| Backend `npm test` | PASS, 44 passed, 0 failed, 0 skipped |
| `docker compose config --quiet` | PASS |

See [final-test-results.md](./final-test-results.md). These are not a claim of
production readiness. The repository's
[limitations.md](./limitations.md) explicitly states:

- Telemetry and remediation/recovery are simulated.
- Three repetitions per scenario/detector configuration are insufficient for
  statistical significance or broad generalization.
- Threshold and Z-score's perfect sample metrics apply only to this synthetic
  batch; Isolation Forest's F1 is 0.145095 in the same batch and depends on
  baseline training, seed, threshold, and fallback labels.
- RCA candidate expansion is bounded to two upstream graph hops; the four RCA
  variants share the candidate set, so this is a scoring/evidence ablation.
- Detection and RCA latency omit network, database, and operator response
  time.
- The single successful simulated remediation is not a production reliability
  estimate.
- Persistence was checked across backend restart with the Compose volume;
  broad production load and failover were not tested.
- Charts can emit transient zero-size layout warnings. The live report records
  these warnings while charts initialize, not a failure to load chart data.

The older [final-validation.md](./final-validation.md) is a distinct
2026-11-02 local-PostgreSQL-18 acceptance report. It documents one evaluation
smoke batch and explicitly says the full matrix was not run in that earlier
session. The later 2026-11-30 experiment report documents the 63-run matrix;
the two records describe different validation sessions.

## 9. EXISTING REFERENCES / LITERATURE (IF ANY)

The checked-in documentation and source comments name methods and technologies
but do not provide formal paper citations, DOI/arXiv references, or a
bibliography. In particular, Isolation Forest, Z-score detection, and ordinary
least-squares regression are implemented/described without a project-supplied
academic citation.

Libraries and runtime references present in the manifests or code include
Express, `pg` (node-postgres), `cors`, `dotenv`, React, React DOM, Vite,
`@vitejs/plugin-react`, Recharts, ESLint and its React plugins, plus Node.js
built-in modules such as `node:test`, `crypto`, and `perf_hooks`. These are
implementation dependencies, not literature references.

