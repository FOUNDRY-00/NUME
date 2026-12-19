/**
 * Health endpoint domain logic (pure, unit-testable).
 */
import { readFileSync } from 'node:fs';

function readServerVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const SERVER_VERSION = readServerVersion();

export interface HealthResponse {
  status: 'ok';
  version: string;
  uptimeSeconds: number;
}

export function buildHealthResponse(nowMs: number, startedAtMs: number): HealthResponse {
  if (nowMs < startedAtMs) {
    throw new Error('health check clock moved backwards');
  }
  return {
    status: 'ok',
    version: SERVER_VERSION,
    uptimeSeconds: Math.floor((nowMs - startedAtMs) / 1000),
  };
}
