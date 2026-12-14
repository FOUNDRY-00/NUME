import { afterAll, describe, expect, it } from 'vitest';
import { buildServer } from '../src/main.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;

d('Phase 27: web client v2', () => {
  it('serves the index with search and trust navigation', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('data-nav="search"');
    expect(res.body).toContain('#/trust');
    expect(res.body).toContain('#/search');
  });

  it('app.js implements search, trust report and CRDT draft views', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('viewSearch');
    expect(res.body).toContain('viewTrust');
    expect(res.body).toContain('viewDraft');
    expect(res.body).toContain('/api/v1/search');
    expect(res.body).toContain('/api/v1/me/trust');
    expect(res.body).toContain('/draft');
    await app.close();
  });

  it('static file serving still blocks traversal', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/..%2f..%2fpackage.json' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  afterAll(async () => { /* pools closed per test via app.close() */ });
});
