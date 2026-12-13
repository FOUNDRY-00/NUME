# NUME Load Testing

Phase 15 deliverable. The harness is dependency-free (Node 22 built-in
`fetch`) and lives in `infra/loadtest/loadtest.mjs`.

## Usage

```bash
docker compose -f infra/docker/docker-compose.yml up -d postgres
DATABASE_URL=postgres://nume:nume@localhost:5432/nume npm run dev  # server

BASE_URL=http://localhost:3000 SCENARIO=feeds DURATION_SECONDS=30 \
CONCURRENCY=20 node infra/loadtest/loadtest.mjs
```

Scenarios: `health`, `ready`, `feeds`, `search`.

## Targets (reference: single 2-vCPU node, local Postgres 16)

| Scenario | p50 | p95 | Error rate |
|---|---|---|---|
| health | < 10 ms | < 25 ms | 0 |
| ready | < 15 ms | < 50 ms | 0 |
| feeds (25 items) | < 80 ms | < 250 ms | < 0.1% |
| search | < 100 ms | < 300 ms | < 0.1% |

Targets are deliberately hardware-relative: record the numbers from your
reference deployment and compare across releases. A run is a regression
when p95 degrades by more than 25% at equal concurrency.

## Method notes

- Closed-model concurrency: `CONCURRENCY` in-flight loops, no pacing, so
  saturation behavior is visible.
- Latencies are client-observed (includes queueing); run server and
  harness on separate machines for honest numbers.
- Feed rankings are runtime-configurable (Phase 7); re-run `feeds` after
  ranking changes.
- Roadmap Phase 16 (reliability) adds soak tests and failure injection
  on top of this harness.
