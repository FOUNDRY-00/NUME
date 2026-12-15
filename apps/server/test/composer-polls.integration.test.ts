import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/main.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;

d('Phase 29: composer, media and polls UI', () => {
  it('app.js supports every post type, raw media upload and poll voting', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.statusCode).toBe(200);
    for (const t of ['text', 'link', 'image', 'video', 'gallery', 'poll']) {
      expect(res.body).toContain('value="' + t + '"');
    }
    expect(res.body).toContain('/api/v1/media');
    expect(res.body).toContain('rawBody');
    expect(res.body).toContain('renderPoll');
    expect(res.body).toContain('/poll/vote');
    expect(res.body).toContain('pollOptions');
    expect(res.body).toContain('mediaIds');
    await app.close();
  });

  it('post view mounts poll results and media attachments', async () => {
    const { app } = await buildServer();
    const res = await app.inject({ method: 'GET', url: '/app.js' });
    expect(res.body).toContain('poll-view');
    expect(res.body).toContain('post-media');
    expect(res.body).toContain('data-vote-option');
    await app.close();
  });
});
