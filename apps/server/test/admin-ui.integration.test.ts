import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/main.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;

d('Phase 28: admin console UI', () => {
  it('exposes the admin entry point in navigation', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('data-nav="admin"');
    await app.close();
  });

  it('app.js implements every admin tab over the Phase 13 API', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('viewAdmin');
    expect(res.body).toContain('/api/v1/admin/stats');
    expect(res.body).toContain('/api/v1/admin/users');
    expect(res.body).toContain('/api/v1/admin/settings');
    expect(res.body).toContain('/api/v1/admin/emails');
    expect(res.body).toContain('/api/v1/admin/audit');
    expect(res.body).toContain('#/admin/');
    await app.close();
  });
});
