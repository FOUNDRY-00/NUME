/**
 * Circuit breaker (Phase 23): fail fast against a dependencies that is
 * already failing instead of piling up connections and latency. Classic
 * closed/open/half-open transitions.
 */

export type BreakerState = 'closed' | 'open' | 'half-open';

export class BreakerOpenError extends Error {
  constructor(public readonly retryInMs: number) {
    super('circuit breaker is open');
    this.name = 'BreakerOpenError';
  }
}

export interface CircuitBreaker {
  readonly state: BreakerState;
  execute<T>(fn: () => Promise<T>): Promise<T>;
  recordSuccess(): void;
  recordFailure(): void;
  reset(): void;
}

export interface CircuitBreakerOptions {
  /** Consecutive failures before the breaker opens. */
  threshold?: number;
  /** How long the breaker stays open before probing again. */
  resetTimeoutMs?: number;
}

export function createCircuitBreaker(options: CircuitBreakerOptions = {}): CircuitBreaker {
  const threshold = Math.max(1, options.threshold ?? 10);
  const resetTimeoutMs = Math.max(100, options.resetTimeoutMs ?? 30000);
  let state: BreakerState = 'closed';
  let failures = 0;
  let openedAt = 0;

  return {
    get state() {
      return state;
    },
    async execute<T>(fn: () => Promise<T>): Promise<T> {
      if (state === 'open') {
        const elapsed = Date.now() - openedAt;
        if (elapsed < resetTimeoutMs) throw new BreakerOpenError(resetTimeoutMs - elapsed);
        state = 'half-open';
      }
      try {
        const result = await fn();
        this.recordSuccess();
        return result;
      } catch (err) {
        this.recordFailure();
        throw err;
      }
    },
    recordSuccess() {
      failures = 0;
      state = 'closed';
    },
    recordFailure() {
      if (state === 'half-open') {
        state = 'open';
        openedAt = Date.now();
        return;
      }
      failures += 1;
      if (failures >= threshold) {
        state = 'open';
        openedAt = Date.now();
      }
    },
    reset() {
      failures = 0;
      state = 'closed';
    },
  };
}

/**
 * Wraps any pool-like object so every query runs through the breaker;
 * everything else (connect, end, ...) passes through untouched.
 */
export function createResilientPool<P extends { query: (...args: unknown[]) => Promise<unknown> }>(pool: P, breaker: CircuitBreaker): P {
  return new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (...args: unknown[]) => breaker.execute(() => (target.query as (...a: unknown[]) => Promise<unknown>)(...args));
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as P;
}
