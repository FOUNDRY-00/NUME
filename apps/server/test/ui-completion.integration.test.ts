import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/main.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;

d('Phase 30: UI completion (scheduling, spoiler, lightbox, moderation)', () => {
  it('app.js implements scheduling, spoiler blur and the lightbox', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('schedule-at');
    expect(res.body).toContain('scheduledFor');
    expect(res.body).toContain('reveal-btn');
    expect(res.body).toContain('bindLightbox');
    expect(res.body).toContain('lightbox');
    await app.close();
  });

  it('app.js implements the community moderation queue over the Phase 9 API', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.body).toContain('viewModeration');
    expect(res.body).toContain('/moderation/reports');
    expect(res.body).toContain('/resolve');
    expect(res.body).toContain('remove_post');
    expect(res.body).toContain('#/mod/');
    await app.close();
  });

  it('post view media block is structurally intact (Phase 29 regression fix)', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.body).toContain('post-media');
    expect(res.body).not.toContain('p.media.map((m) =>\n      \'<div class="meta"><a href="#/draft/');
    await app.close();
  });
});
