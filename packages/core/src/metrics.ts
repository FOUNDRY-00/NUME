import { Registry, collectDefaultMetrics, Histogram, Counter } from 'prom-client';

export interface Metrics {
  registry: Registry;
  httpRequestDuration: Histogram<string>;
  httpRequestsTotal: Counter<string>;
}

export function createMetrics(): Metrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const httpRequestDuration = new Histogram({
    name: 'nume_http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
    registers: [registry],
  });
  const httpRequestsTotal = new Counter({
    name: 'nume_http_requests_total',
    help: 'Total HTTP requests',
    labelNames: ['method', 'route', 'status'] as const,
    registers: [registry],
  });
  return { registry, httpRequestDuration, httpRequestsTotal };
}
