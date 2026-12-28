# PostgreSQL persistence verification

## Procedure and result

The stack was running with PostgreSQL storage. Before stopping the backend,
API reads captured the latest run, telemetry, incident/RCA ranking, evaluation
batch, forecast, remediation, and audit records. The backend was stopped with
`docker compose stop backend`; `docker compose ps -a` showed the backend in
`Exited (137)` state while PostgreSQL remained healthy. It was restarted with
`docker compose start backend`. After three initial connection retries during
startup, `/api/health` returned `status: ok`, `storage: postgres`, and
`database: connected`.

The same API reads were then repeated. Identifiers, counts, and workflow
statuses below were equal before and after the backend stop/start:

| Resource | Persisted evidence after restart |
|---|---|
| Latest run | `438a8b4b-2a0a-44cb-a6d2-3d79b5c69d77`; `DATABASE_SIMULTANEOUS_001`; Isolation Forest; seed `20261192` |
| Latest run telemetry | 265 records |
| Latest incident | `4beaf1c9-5566-4756-9f5b-a5c2c3ca18b5`; open; 4 dependency-aware candidates; Database Service Top-1 |
| Evaluation batch | `55101425-d059-4a99-9a1a-1422d9a66754`; completed 63/63; 63 stored results |
| Forecast | `7a6c9eff-fa41-4623-bb20-83de3d2bca75`; frontend `latency_ms`; current 1800, predicted 3595.296, confidence 0.98 |
| Remediation | `1081d828-9d64-4d8f-b453-37c07f0f7dcb`; completed; recovery verified |
| Remediation audit trail | 5 transition entries |
| Global audit query | 5 remediation-linked audit records, all present after restart |

The before/after comparison passed for the run ID, telemetry count, incident
ID, evaluation ID and result count, forecast ID, remediation ID and status,
recovery result, and both audit counts.

## Frontend check

The shared browser page was reloaded after the backend restart. After the
initial data fetch completed, the dashboard reported `Dashboard data loaded`.
It displayed the completed `55101425-d059-4a99-9a1a-1422d9a66754` batch at
63/63 runs and the latest run `438a8b4b-2a0a-44cb-a6d2-3d79b5c69d77`.
Persisted run history, evaluation results, incident detail, and
Database-Service RCA data were present. The frontend server also returned HTTP
200.

## Operational note

The PostgreSQL volume was retained throughout; no `docker compose down -v`
or volume deletion was used. The backend's explicit stop ended with container
exit code 137, then it restarted and reconnected successfully. Persistence
checks passed, but graceful shutdown behavior was not evaluated. The Compose
pool remains configured for 20 connections with a 15-second acquisition
timeout. Dashboard chart components emitted transient zero-size warnings
while layout initialized; they did not prevent the persisted data from
loading.
