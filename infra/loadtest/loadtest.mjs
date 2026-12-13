#!/usr/bin/env node
/**
 * NUME load test harness (Phase 15). Dependency-free: Node 22 built-in
 * fetch only. See docs/load-testing.md for scenarios and targets.
 *
 *   BASE_URL=http://localhost:3000 SCENARIO=feeds DURATION_SECONDS=30 \
 *   CONCURRENCY=20 node infra/loadtest/loadtest.mjs
 */
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const DURATION_MS = Number(process.env.DURATION_SECONDS ?? 30) * 1000;
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY ?? 20));
const SCENARIO = process.env.SCENARIO ?? "health";

const SCENARIOS = {
  health: { method: "GET", path: "/healthz" },
  ready: { method: "GET", path: "/readyz" },
  feeds: { method: "GET", path: "/api/v1/feeds/latest?limit=25" },
  search: { method: "GET", path: "/api/v1/search?q=nume" },
};

const scenario = SCENARIOS[SCENARIO];
if (!scenario) {
  process.stderr.write("unknown scenario: " + SCENARIO + " (expected one of " + Object.keys(SCENARIOS).join(", ") + ")" + String.fromCharCode(10));
  process.exit(1);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main() {
  const latencies = [];
  let errors = 0;
  let statusCounts = {};
  const deadline = Date.now() + DURATION_MS;
  const worker = async () => {
    while (Date.now() < deadline) {
      const started = performance.now();
      try {
        const res = await fetch(BASE_URL + scenario.path, { method: scenario.method });
        statusCounts[res.status] = (statusCounts[res.status] ?? 0) + 1;
        if (!res.ok) errors += 1;
        await res.arrayBuffer();
      } catch {
        errors += 1;
      }
      latencies.push(performance.now() - started);
    }
  };
  const startedAt = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const elapsedS = (performance.now() - startedAt) / 1000;
  latencies.sort((a, b) => a - b);
  const report = {
    scenario: SCENARIO,
    target: BASE_URL,
    concurrency: CONCURRENCY,
    durationSeconds: Math.round(elapsedS * 10) / 10,
    requests: latencies.length,
    rps: Math.round((latencies.length / elapsedS) * 10) / 10,
    errors,
    statusCounts,
    latencyMs: {
      p50: Math.round(percentile(latencies, 50) * 10) / 10,
      p95: Math.round(percentile(latencies, 95) * 10) / 10,
      p99: Math.round(percentile(latencies, 99) * 10) / 10,
      max: latencies.length > 0 ? Math.round(latencies[latencies.length - 1] * 10) / 10 : 0,
    },
  };
  process.stdout.write(JSON.stringify(report, null, 2) + String.fromCharCode(10));
}

main();
