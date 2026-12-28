# Telemetry units

The telemetry generator stores and displays these units:

| Metric | Stored value | Display unit | Meaning |
|---|---:|---|---|
| `cpu_usage` | Percentage points | `%` | CPU utilization |
| `memory_usage` | Percentage points | `%` | Memory utilization |
| `latency_ms` | Milliseconds | `ms` | Response latency |
| `error_rate` | Percentage points | `%` | Error rate in the generator's percentage scale |
| `packet_loss` | Percentage points | `%` | Packet loss in the generator's percentage scale |

The prototype's normal and fault ranges use these stored scales consistently.
For example, `latency_ms: 1613.30` is displayed as `1613.30 ms`; it is not
treated as a percentage. `error_rate: 5` means 5 percent in this implementation.
