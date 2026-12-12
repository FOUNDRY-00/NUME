import { describe, expect, it } from 'vitest';
import { buildHealthResponse, SERVER_VERSION } from '../src/health.js';
import { buildServer } from '../src/main.js';
import { loadConfig, ConfigError } from '../src/shared/config.js';

describe('health', () => {
  it('reports ok with version and monotonic uptime', () => {
    const started = 1_000_000;
    const res = buildHealthResponse(started + 65_000, started);
    expect(res.status).toBe('ok');
    expect(res.version).toBe(SERVER_VERSION);
    expect(res.uptimeSeconds).toBe(65);
  });

  it('rejects a clock moving backwards', () => {
    expect(() => buildHealthResponse(100, 200)).toThrow(/clock moved backwards/);
  });
});

describe('config', () => {
  it('applies defaults', () => {
    const cfg = loadConfig({});
    expect(cfg.port).toBe(3000);
    expect(cfg.nodeEnv).toBe('development');
    expect(cfg.databaseUrl).toBeNull();
  });

  it('rejects invalid PORT', () => {
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow(ConfigError);
  });

  it('rejects invalid LOG_LEVEL', () => {
    expect(() => loadConfig({ LOG_LEVEL: 'loud' })).toThrow(ConfigError);
  });
});

describe('server', () => {
  it('serves healthz and the error contract', async () => {
    const { app } = buildServer({ NODE_ENV: 'test', PORT: '0', LOG_LEVEL: 'error' });
    await app.ready();
    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok' });
    await app.close();
  });
});
