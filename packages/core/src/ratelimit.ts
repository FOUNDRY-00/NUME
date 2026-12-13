/**
 * Dependency-free fixed-window rate limiter (Phase 14).
 * In-process, per-key counters; suitable for a single modular-monolith
 * node. A shared-store backend (Redis-compatible) can replace it later
 * without changing call sites.
 */
export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string, limit: number, nowMs?: number): RateLimitDecision;
  reset(): void;
}

export function createRateLimiter(windowMs = 60000): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    check(key: string, limit: number, nowMs: number = Date.now()): RateLimitDecision {
      const entry = windows.get(key);
      if (!entry || nowMs - entry.start >= windowMs) {
        windows.set(key, { start: nowMs, count: 1 });
        return { allowed: true, limit, remaining: limit - 1, retryAfterSeconds: 0 };
      }
      entry.count += 1;
      if (entry.count > limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil((entry.start + windowMs - nowMs) / 1000));
        return { allowed: false, limit, remaining: 0, retryAfterSeconds };
      }
      return { allowed: true, limit, remaining: limit - entry.count, retryAfterSeconds: 0 };
    },
    reset(): void {
      windows.clear();
    },
  };
}
