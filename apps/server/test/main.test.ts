import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/main.js';

describe('server (Phase 2)', () => {
  it('serves healthz, readyz and metrics', async () => {
    const { app } = buildServer({ NODE_ENV: 'test', PORT: '0', LOG_LEVEL: 'error' });
    await app.ready();

    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok' });

    const ready = await app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({ status: 'ready', db: 'not_configured' });

    const metricsRes = await app.inject({ method: 'GET', url: '/metrics' });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.body).toContain('nume_http_requests_total');
    await app.close();
  });

  it('returns the stable error contract for bad JSON bodies', async () => {
    const { app } = buildServer({ NODE_ENV: 'test', PORT: '0', LOG_LEVEL: 'error' });
    await app.ready();
    const res = await app.inject({
      method: 'POST',
      url: '/healthz',
      payload: '{not json',
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
    await app.close();
  });

  it('counts requests in metrics middleware', async () => {
    const { app, metrics } = buildServer({ NODE_ENV: 'test', PORT: '0', LOG_LEVEL: 'error' });
    await app.ready();
    await app.inject({ method: 'GET', url: '/healthz' });
    const snapshot = await metrics.registry.getSingleMetricAsString('nume_http_requests_total');
    expect(snapshot).toContain('nume_http_requests_total');
    await app.close();
  });
});
