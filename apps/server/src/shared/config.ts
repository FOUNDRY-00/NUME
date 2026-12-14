/**
 * Shared configuration loading for the NUME server.
 * Secrets come from the environment only (SECURITY.md baseline).
 */

export interface ServerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  databaseUrl: string | null;
  appSecret: string;
  mediaRoot: string;
  publicBaseUrl: string;
  databaseReplicaUrl: string | null;
  dbBreakerThreshold: number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function parseLogLevel(raw: string | undefined): ServerConfig["logLevel"] {
  const level = raw ?? 'info';
  if (level === 'debug' || level === 'info' || level === 'warn' || level === 'error') {
    return level;
  }
  throw new ConfigError("Invalid LOG_LEVEL: " + String(raw));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnvRaw = env['NODE_ENV'] ?? 'development';
  if (nodeEnvRaw !== 'development' && nodeEnvRaw !== 'test' && nodeEnvRaw !== 'production') {
    throw new ConfigError("Invalid NODE_ENV: " + nodeEnvRaw);
  }
  const portRaw = env['PORT'] ?? '3000';
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError("Invalid PORT: " + portRaw);
  }
  const appSecret = env['APP_SECRET'] ?? null;
  if (nodeEnvRaw === 'production' && !appSecret) {
    throw new ConfigError("APP_SECRET is required in production");
  }
  return {
    nodeEnv: nodeEnvRaw,
    port,
    logLevel: parseLogLevel(env["LOG_LEVEL"]),
    databaseUrl: env["DATABASE_URL"] ?? null,
    appSecret: appSecret ?? "dev-only-insecure-secret",
    mediaRoot: env["MEDIA_ROOT"] ?? "./data/media",
    publicBaseUrl: env["PUBLIC_BASE_URL"] ?? "http://localhost:3000",
    databaseReplicaUrl: env["DATABASE_REPLICA_URL"] ?? null,
    dbBreakerThreshold: Math.max(1, Number.parseInt(env["DB_BREAKER_THRESHOLD"] ?? "10", 10) || 10),
  };
}
