# Known limitations

- Telemetry values are simulated. The frontend and backend do not change real
  infrastructure.
- Isolation Forest is trained per service and metric from the run's baseline
  telemetry. It uses a deterministic seeded random source and a fixed anomaly
  threshold; fallback labels may be used when generated telemetry has no label
  or training data is insufficient.
- RCA candidate expansion is bounded to direct and indirect upstream
  dependencies at two graph hops. It adds supporting dependency candidates, but
  does not claim a candidate is anomalous simply because it was expanded.
- The four RCA variants implement different scoring weights and evidence
  sources. The candidate set is shared for a run, so the comparison is a
  scoring/feature ablation rather than a detector-candidate experiment.
- The final experiment covered all seven configured scenarios, three
  detectors, four RCA variants, and three repetitions (63 generated runs).
  Three repetitions per configuration are not enough to establish statistical
  significance or generalize beyond these simulated scenarios.
- Threshold and Z-score produced perfect sample-level detector metrics in this
  synthetic batch; this is not evidence of equivalent production performance.
  Isolation Forest's results depend on its per-run baseline training,
  deterministic seed, fixed threshold, and fallback labels when applicable.
- Alert reduction uses the implementation's raw RCA telemetry count and
  grouped-incident count, not production page volume. Duplicate counts in the
  export are derived from increments of cumulative per-incident counters
  between persisted run snapshots.
- Detection and RCA diagnosis latency are local simulation measurements; they
  do not include network, database, or operator response latency.
- Remediation and recovery verification use generated telemetry and do not
  execute changes against real services. The one successful simulated
  workflow is not a general remediation success-rate estimate.
- PostgreSQL persistence was verified across a backend stop/start using the
  Compose volume. The backend pool is configured for 20 connections with a
  15-second acquisition timeout to accommodate concurrent dashboard reads;
  broader production load and failover behavior have not been tested.
- The refreshed frontend loaded persisted run history, evaluation charts,
  incident ranking, and telemetry. Charts may emit transient zero-size
  warnings while their layout initializes; these did not prevent data from
  loading.
- The final rerun used evaluation `55101425-d059-4a99-9a1a-1422d9a66754`,
  seeds `20261130`–`20261192`, and 21 runs per detector. Isolation Forest's
  measured F1 was `0.145095` in this synthetic batch; this is one small,
  deterministic experiment, not evidence of production performance.
- The backend container exited with code 137 after the explicit Compose stop
  and was restarted successfully. PostgreSQL records were unchanged; graceful
  shutdown behavior was not evaluated as part of this verification.
- The browser emitted one 404 resource-load error during the initial refresh.
  Its URL was not exposed by the browser event report; the dashboard completed
  loading afterward, so the specific missing resource remains unidentified.
