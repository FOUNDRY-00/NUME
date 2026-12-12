/**
 * NUME server entry point.
 * Phase 1 vertical slice: configuration, structured logging, health endpoint.
 */
import Fastify from 'fastify';
import { buildHealthResponse } from './health.js';
import { loadConfig, ConfigError } from './shared/config.js';
import { createLogger } from './shared/logger.js';

export function buildServer(env: NodeJS.ProcessEnv = process.env) {
  const config = loadConfig(env);
  const logger = createLogger(config.logLevel);
  const startedAtMs = Date.now();

  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });

  app.get('/healthz', async () => buildHealthResponse(Date.now(), startedAtMs));

  app.get('/readyz', async () => {
    // Phase 2 adds database readiness here. Until then the app is ready when serving.
    return { status: 'ready' };
  });

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ConfigError || err.statusCode === 400) {
      void reply.status(400).send({
        error: { code: 'VALIDATION_FAILED', message: 'Invalid request', requestId: reply.request.id },
      });
      return;
    }
    logger.error('unhandled error', { err: err.message, requestId: reply.request.id });
    void reply.status(500).send({
      error: { code: 'INTERNAL', message: 'Internal server error', requestId: reply.request.id },
    });
  });

  return { app, config, logger };
}

const isDirectRun = process.argv[1]?.replace(/\\/g, '/').endsWith('main.ts')
  || process.argv[1]?.replace(/\\/g, '/').endsWith('main.js');

if (isDirectRun) {
  const { app, config, logger } = buildServer();
  app
    .listen({ port: config.port, host: '0.0.0.0' })
    .then(() => logger.info('server started', { port: config.port, env: config.nodeEnv }))
    .catch((err) => {
      logger.error('failed to start', { err: String(err) });
      process.exit(1);
    });
}
