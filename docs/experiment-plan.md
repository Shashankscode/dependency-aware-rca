# Experiment plan

The existing evaluation API supports all configured scenarios, threshold,
Z-score, Isolation Forest, four RCA methods, repetitions, and a deterministic
seed policy.

Recommended matrix:

1. Scenario: every configured scenario.
2. Detector: `threshold`, `z-score`, `isolation-forest`.
3. RCA: `severity-only`, `severity-plus-timing`,
   `severity-timing-dependency`, `full-rca`.
4. Repetitions: configurable through `POST /api/evaluation/runs`.
5. Seed: batch `seedStart` plus zero-based run order.

RCA variants:

- Severity Only: normalized anomaly severity.
- Severity + Timing: severity and earliest-anomaly precedence.
- Severity + Timing + Dependency: severity, timing, dependency influence,
  and upstream penalty.
- Full-RCA: all dependency-aware components plus propagation consistency and
  distinct correlated-alert evidence.

Detector metrics are aggregate per-run/per-scenario batch metrics. RCA metrics
are Top-1, Top-3, MRR, and diagnosis latency, separated by detector and scenario.
