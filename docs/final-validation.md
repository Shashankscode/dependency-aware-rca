# Final live validation

Validation date: 2026-11-02  
Storage: local PostgreSQL 18, database name `aiops`  
Backend: `npm start` on port 3001  
Frontend: Vite dev server on port 5173

Secrets and connection strings are intentionally omitted.

## Acceptance matrix

| Check | Status | Evidence |
|---|---|---|
| Current implementation and worktree inspected | PASS | Repository files, routes, schema, package scripts, and current process ownership inspected |
| PostgreSQL accepts connections | PASS | `localhost:5432` accepted connections; backend health reported `storage: postgres` |
| Schema and reference-data synchronization | PASS | 7 components, 6 dependencies, and 7 scenarios; restart did not duplicate them |
| Historical run, telemetry, alerts, and incident reads | PASS | Run `63cedcb8-6b96-415a-9aa8-c81b4faae873`; incident `64c4eed9-f8a2-4deb-b7b4-17911e5b00bf` |
| Backend restart persistence | PASS | Same run/incident IDs and 265 telemetry records before and after restart |
| Frontend refresh and historical-data display | PASS | Browser loaded the persisted scenario list and fixture run after a clean refresh |
| Browser console/network cleanliness | PASS | The only 404 was identified as the expected empty-state request `/api/incidents/<incidentId>/remediation` for an incident without a recommendation; the UI handles it without displaying an error |
| Scenario, detector, alert correlation, incident, and RCA | PASS | Existing fixture plus acceptance-generated runs; all four RCA ranking keys present |
| Prediction persistence | PASS | Prediction `fff4d5d7-37a1-4c7d-8760-6dbb6178f42` returned 201 and survived restart |
| Approval-gated remediation and recovery | PASS | Recommendation remained pending, pre-approval execution returned 409, approved execution completed and verified recovery |
| Invalid workflow operations | PASS | Unknown incident/remediation returned 404; invalid and repeated transitions returned 409 |
| Audit persistence | PASS | Audit API returned remediation, recovery, and scenario lifecycle actions after restart |
| Normalized/JSONB consistency | PASS | 793 `telemetry` and 793 `scenario_run_telemetry` records; zero value mismatches and zero missing normalized records |
| Evaluation smoke batch and exports | PASS | Evaluation `274054e2-c5a6-4015-97cb-922f427d4219`, one run, persisted JSON and CSV exports |
| Full reproducible experiment matrix | NOT RUN | Only the smallest representative batch was run in this acceptance session |
| Failure-injection transaction tests | NOT RUN | No isolated failure-injection database was configured |
| Backend regression tests | PASS | `npm test` exited 0 |
| Frontend lint | PASS | `npm run lint` exited 0 |
| Frontend production build | PASS | `npm run build` exited 0 |
| Docker Compose configuration | PASS | `docker compose config` exited 0; containers were not started |

## Live database and workflow results

Initial operational counts were 1 scenario run, 265 records in each telemetry
representation, 5 alerts, 1 incident, 7 components, 6 dependencies, and 7
scenarios. Acceptance workflow actions added persisted prediction,
remediation, recovery telemetry, audit entries, and evaluation data. Final
counts were 3 scenario runs, 793 records in each telemetry representation, 11
alerts, 3 incidents, 1 prediction, 2 remediations, 22 audit logs, and 1
completed evaluation batch.

The primary approval workflow used remediation
`cb36f314-82f4-4c87-a769-2363f6a1ff1b`. A second acceptance-generated workflow
was used to verify the telemetry consistency fix:
run `45c382dc-552e-4071-8191-5e80c831e6d4`, incident
`7e154c65-70cc-4bf3-b042-e921c7f1c026`, remediation
`04e67ef5-8b4a-4b45-9aca-3078528893aa`.

The evaluation smoke test used scenario `CPU_GATEWAY_001`, detector
`threshold`, seed `20261102`, one repetition, and all four supported RCA
methods. It completed with detector precision/recall/F1 of 1/1/1, zero
false-positive rate and zero detection delay for this single run. All four RCA
variants had Top-1 and Top-3 accuracy of 1 and MRR of 1. These are descriptive
single-run results, not statistically significant claims.

## Defects fixed

- [`backend/persistence.js`](../backend/persistence.js) now writes
  remediation recovery telemetry to both normalized telemetry tables within
  the same transaction.
- [`backend/persistence.js`](../backend/persistence.js) retries transient
  PostgreSQL initialization failures before entering degraded mode.
- One legacy recovery record missing from the normalized table was safely
  backfilled without deleting or changing existing operational records.

## Evidence artifacts

- [`baseline.json`](./validation-evidence/baseline.json)
- [`after-restart.json`](./validation-evidence/after-restart.json)
- [`workflow.json`](./validation-evidence/workflow.json)
- [`evaluation-smoke.json`](./validation-evidence/evaluation-smoke.json)
- [`fix-verification.json`](./validation-evidence/fix-verification.json)
- [`final-database-check.json`](./validation-evidence/final-database-check.json)

## Remaining manual checks

Open `http://localhost:5173`, refresh once PostgreSQL and the backend report
healthy, select the historical run
`63cedcb8-6b96-415a-9aa8-c81b4faae873`, and confirm the telemetry, alert
evidence, incident, and RCA panels. The remediation lookup may return 404 until
a recommendation exists; this is the documented empty state, not a failed
workflow.
