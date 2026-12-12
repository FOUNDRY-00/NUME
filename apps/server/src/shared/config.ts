/**
 * Shared configuration loading for the NUME server.
 * Phase 1: environment parsing only. Phase 2 adds file/secret-store sources.
 */

export interface ServerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  databaseUrl: string | null;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parseLogLevel(raw: string | undefined): ServerConfig['logLevel'] {
  const level = raw ?? 'info';
  if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') {
    return level;
  }
  throw new ConfigError(`Invalid LOG_LEVEL: ${raw}`);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnvRaw = env['NODE_ENV'] ?? 'development';
  if (nodeEnvRaw !== 'development' && nodeEnvRaw !== 'test' && nodeEnvRaw !== 'production') {
    throw new ConfigError(`Invalid NODE_ENV: ${nodeEnvRaw}`);
  }
  const portRaw = env['PORT'] ?? '3000';
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError(`Invalid PORT: ${portRaw}`);
  }
  return {
    nodeEnv: nodeEnvRaw,
    port,
    logLevel: parseLogLevel(env['LOG_LEVEL']),
    databaseUrl: env['DATABASE_URL'] ?? null,
  };
}
