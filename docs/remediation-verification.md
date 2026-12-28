# Simulated remediation verification

## Workflow evidence

The full workflow used the focused hidden-database Threshold run
`12a75615-2346-45b7-9b14-bb0c93f0dad0` and incident
`7d07af63-324a-48ba-a741-5e1c0825e3dc`.

1. Requested and reviewed the recommendation:
   **Simulate restoring the database connection pool** for
   `database-service`.
2. Approved it as `final verification operator`.
3. Executed the simulated action; it generated post-action `latency_ms`
   telemetry with ID `c820b33a-e077-4349-a692-0fe65c643050`.
4. Verified recovery from that telemetry.

The remediation ID is `1081d828-9d64-4d8f-b453-37c07f0f7dcb`. Its final
status was `completed`; recovery returned `recovered: true`.

| Evidence | Actual value |
|---|---:|
| Recommendation confidence | 0.675 |
| Pre-action database latency | 643.84 ms |
| Post-action observed latency | 150 ms |
| Allowed recovery limit | 500 ms |
| Recovery verified | Yes |
| Simulated execution | Completed |

## Audit evidence

The remediation record contains these five ordered transition entries:

1. `recommendation_created`
2. `approved`
3. `execution_started`
4. `execution_completed`
5. `recovery_verified`

The PostgreSQL-backed global audit query returned five records for this
remediation with action types `remediation_recommended`,
`remediation_approved`, `remediation_executed`, `remediation_completed`, and
`recovery_verified`.

This was a simulated workflow. It did not change an actual database,
connection pool, service, or infrastructure.
