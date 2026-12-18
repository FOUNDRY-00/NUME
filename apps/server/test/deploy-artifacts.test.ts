import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoRoot = resolve(process.cwd(), '..', '..');

function read(p: string): string {
  return readFileSync(resolve(repoRoot, p), 'utf8');
}

describe('Phase 26: deployment artifacts', () => {
  it('worker image runs the compiled worker entrypoint with healthcheck', () => {
    const df = read('infra/docker/worker.Dockerfile');
    expect(df).toContain('CMD ["node", "dist/main.js"]');
    expect(df).toContain('build -w @nume/worker');
    expect(df).toContain('packages/core/dist');
    expect(df).toContain('HEALTHCHECK');
  });

  it('server image has a healthcheck and ships the web client', () => {
    const df = read('infra/docker/server.Dockerfile');
    expect(df).toContain('HEALTHCHECK');
    expect(df).toContain('/healthz');
    expect(df).toContain('apps/web/public');
    expect(df).toContain('packages/core/dist');
  });

  it('production compose runs postgres, server, worker and proxy with health gates', () => {
    const compose = read('infra/docker/docker-compose.prod.yml');
    expect(compose).toContain('pgvector/pgvector:pg16');
    expect(compose).toContain('worker.Dockerfile');
    expect(compose).toContain('caddy:2-alpine');
    expect(compose).toContain('service_healthy');
    expect(compose).toContain('pgdata:');
    expect(compose).toContain('media:');
    expect(compose).toContain('env_file: ../../.env');
    expect(compose).toContain('no-new-privileges:true');
  });

  it('.env.example documents every production-critical variable', () => {
    const env = read('.env.example');
    for (const key of ['APP_SECRET', 'DATABASE_URL', 'PUBLIC_BASE_URL', 'MEDIA_ROOT', 'POSTGRES_PASSWORD', 'SITE_ADDRESS', 'DB_BREAKER_THRESHOLD', 'MAIL_FROM']) {
      expect(env).toContain(key);
    }
  });

  it('proxy routes to the server and deploys are one command', () => {
    const caddy = read('infra/docker/Caddyfile');
    expect(caddy).toContain('reverse_proxy server:3000');
    expect(caddy).toContain('private_ranges');
    expect(caddy).toContain('X-Frame-Options');
    const deploy = read('scripts/deploy.sh');
    expect(deploy).toContain('up -d');
    expect(deploy).toContain('healthz');
  });

  it('operations alerting checklist covers readiness and metrics', () => {
    const doc = read('docs/ops/alerting.md');
    expect(doc).toContain('/readyz');
    expect(doc).toContain('/metrics');
    expect(doc).toContain('dead-man');
  });
});
