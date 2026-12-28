# Final experiment results

## Executed batch

The batch was submitted to `POST /api/evaluation/runs` and completed in
PostgreSQL:

- Evaluation ID: `55101425-d059-4a99-9a1a-1422d9a66754`
- Status: completed, 63/63 generated runs and 63 persisted evaluation results
- Scenarios: `CPU_GATEWAY_001`, `MEMORY_ORDER_001`,
  `DATABASE_CASCADE_001`, `PACKET_LOSS_001`, `PAYMENT_CRASH_001`,
  `DATABASE_HIDDEN_CASCADE_001`, and `DATABASE_SIMULTANEOUS_001`
- Detectors: threshold, Z-score, and Isolation Forest
- RCA methods per run: Severity Only, Severity + Timing,
  Severity + Timing + Dependency, and Full-RCA
- Repetitions: 3 for each scenario/detector pair
- Starting seed: `20261130`; ending seed: `20261192`
- Deterministic seed rule: `seedStart` plus zero-based scenario/detector/
  repetition run order

The export [experiment-results.csv](../results/experiment-results.csv) has
exactly 63 rows, one per generated run. Each row has separate
variant-prefixed columns for predicted root cause, Top-1/Top-3 correctness,
ground-truth rank, and reciprocal rank for all four RCA methods. It also
includes detector delay, raw alerts, grouped incidents, duplicate-counter
deltas, and not-applicable batch remediation fields. The duplicate-counter
deltas sum to 218 across the batch. The three direct focused runs below are
separate from those 63 batch runs.

## Hidden database scenario

The `DATABASE_HIDDEN_CASCADE_001` focused runs were each generated with a
different detector. Database Service was included in all three candidate sets;
each candidate record reports it as detector-flagged and as a direct and
indirect upstream dependency of detector flags. It was not inserted into a
ranking by ground truth.

| Detector | Seed | Run ID | Incident ID |
|---|---:|---|---|
| Threshold | 20261127 | `12a75615-2346-45b7-9b14-bb0c93f0dad0` | `7d07af63-324a-48ba-a741-5e1c0825e3dc` |
| Z-score | 20261128 | `8e0506b7-3eed-4b47-928e-258cd8e586b5` | `7d07af63-324a-48ba-a741-5e1c0825e3dc` |
| Isolation Forest | 20261129 | `4a34a379-92d6-49d1-9472-64a2770ea40d` | `7d07af63-324a-48ba-a741-5e1c0825e3dc` |

| Detector | RCA variant | Top-1 | Top-3 ordering | Ground-truth rank | Reciprocal rank |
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

### Why the ablations rank differently

The database remains a candidate; the lower ablation ranks are caused by score
ordering, not candidate omission or forced insertion.

- In Severity Only, all three detectors gave symptom candidates a severity
  score of `1.0`. Database Service scored `0.6` for Threshold, `0.4217` for
  Z-score, and `0.5` for Isolation Forest, so it ranked fourth.
- With timing, Database Service has a timing score of `1.0` and earliest
  evidence at `09:00:02` for Threshold and Isolation Forest, and `09:00:06`
  for Z-score. Threshold and Z-score then rank it first. Isolation Forest's
  database score is `0.75`, but Authentication Service (`0.8065`) and API
  Gateway (`0.7903`) still score higher in the timing-only variant, leaving
  the database third.
- Dependency-aware RCA assigns Database Service dependency score `1.0` in
  these runs and ranks it first for all detectors.
- In Full-RCA, Database Service's correlated evidence and propagation
  consistency scores are both `1.0`, with upstream penalty `0`. Its final
  scores are `0.92` (Threshold), `0.88434` (Z-score), and `0.90` (Isolation
  Forest); it ranks first in all three.

No candidate-selection or scoring change was warranted: the dependency-aware
and Full-RCA rankings find the ground truth without forcing it into the
ranking.

## Aggregate metrics

Values below are sourced from [final-metrics.csv](../results/final-metrics.csv).
Detector precision, recall, F1, and false-positive rate are macro-averaged
from the per-run telemetry-sample scores over 21 runs per detector. Detection
delay is averaged over runs. Alert reduction is pooled as one minus grouped
incident count divided by raw alert count. RCA values are averages over 21
run-level results for each detector/variant. The CSV states the evaluation
level and aggregation for every metric.

### Detector metrics

| Detector | Precision | Recall | F1 | False-positive rate | Detection delay (s) | Alert reduction |
|---|---:|---:|---:|---:|---:|---:|
| Threshold | 1.000000 | 1.000000 | 1.000000 | 0.000000 | 0.476190 | 0.758621 |
| Z-score | 1.000000 | 1.000000 | 1.000000 | 0.000000 | 0.142857 | 0.758621 |
| Isolation Forest | 0.082748 | 0.642862 | 0.145095 | 0.110243 | 1.000000 | 0.671875 |

### RCA metrics

| Detector | RCA variant | Top-1 accuracy | Top-3 accuracy | MRR | Diagnosis latency (ms) |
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

The workflow-only remediation success rate and recovery verification result
are both `1.0` over one simulated workflow. These are not estimates of
production remediation reliability.

## Reproduction request

The batch request body was:

```json
{
  "scenarioIds": [
    "CPU_GATEWAY_001",
    "MEMORY_ORDER_001",
    "DATABASE_CASCADE_001",
    "PACKET_LOSS_001",
    "PAYMENT_CRASH_001",
    "DATABASE_HIDDEN_CASCADE_001",
    "DATABASE_SIMULTANEOUS_001"
  ],
  "detectors": ["threshold", "z-score", "isolation-forest"],
  "variants": [
    "severity-only",
    "severity-plus-timing",
    "severity-timing-dependency",
    "full-rca"
  ],
  "repetitions": 3,
  "seedStart": 20261130
}
```

The API reported this batch complete at 63/63 with all 63 result records
stored in PostgreSQL.
