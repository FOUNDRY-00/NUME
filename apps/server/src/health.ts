/**
 * Health endpoint domain logic (pure, unit-testable).
 */

export const SERVER_VERSION = '0.1.0';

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
