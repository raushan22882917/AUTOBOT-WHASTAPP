# Service level objectives (targets, not guarantees)

| SLI | Objective | Notes |
|---|---|---|
| API availability (`/readyz` success) | 99.9% monthly | single-region deployment; depends on your hosting SLA |
| Chat first-token latency p50 | < 1.5 s | excluding provider latency spikes; demo model is local |
| Ingestion, 100-page site | minutes | bounded by crawl politeness and embedding provider |
| Webhook delivery | first attempt < 10 s; retries 1m/5m/30m/2h/6h | at-least-once; consumers must dedupe on `data.id`/`X-Agentbase-Delivery` |
| RPO / RTO | RPO ≤ 24 h (nightly dump) / RTO ≤ 2 h | verify with the restore drill |

Measured locally (single API process, M-series laptop, light endpoints, 20 concurrent clients): ~4.5k req/s, p99 < 20 ms on `/healthz`, `/readyz`, `/v1/models`. This is a smoke benchmark, not a capacity plan; chat throughput is dominated by the model provider.
