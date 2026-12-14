/**
 * Scale-out cache (Phase 23): a shared key-value store backed by Postgres
 * (shared_kv) so cache and counters survive across nodes, plus an
 * in-memory fallback for single-node deployments. Redis-compatible stores
 * can implement the same CacheStore interface later.
 */
import type { DbPool } from './db/pool.js';

export interface CacheStore {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlMs?: number): Promise<void>;
  del(key: string): Promise<void>;
}

export function createPgCacheStore(pool: DbPool, options?: { defaultTtlMs?: number }): CacheStore {
  const defaultTtlMs = options?.defaultTtlMs ?? 60000;
  return {
    async get<T>(key: string): Promise<T | null> {
      const res = await pool.query<{ value: unknown }>(
        'SELECT value FROM shared_kv WHERE key = $1 AND (expires_at IS NULL OR expires_at > now())',
        [key],
      );
      return (res.rows[0]?.value ?? null) as T | null;
    },
    async set<T>(key: string, value: T, ttlMs?: number): Promise<void> {
      const ttl = ttlMs ?? defaultTtlMs;
      await pool.query(
        'INSERT INTO shared_kv (key, value, expires_at) VALUES ($1, $2::jsonb, ' +
          'CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $3::float8 / 1000.0) END) ' +
          'ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, ' +
          'expires_at = CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $3::float8 / 1000.0) END, ' +
          'updated_at = now()',
        [key, JSON.stringify(value ?? null), ttl],
      );
    },
    async del(key: string): Promise<void> {
      await pool.query('DELETE FROM shared_kv WHERE key = $1', [key]);
    },
  };
}

/** Process-local TTL cache with a bounded entry count (LRU-ish eviction). */
export function createMemoryCacheStore(maxEntries = 10000): CacheStore {
  const entries = new Map<string, { value: unknown; expiresAt: number }>();
  return {
    async get<T>(key: string): Promise<T | null> {
      const hit = entries.get(key);
      if (!hit) return null;
      if (hit.expiresAt !== 0 && hit.expiresAt <= Date.now()) {
        entries.delete(key);
        return null;
      }
      return hit.value as T;
    },
    async set<T>(key: string, value: T, ttlMs?: number): Promise<void> {
      if (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { value, expiresAt: ttlMs ? Date.now() + ttlMs : 0 });
    },
    async del(key: string): Promise<void> {
      entries.delete(key);
    },
  };
}

export interface SharedRateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Fixed-window rate limiter backed by shared_kv: one atomic upsert per
 * check, so the same limit is enforced across every node (the in-memory
 * limiter is per-process only).
 */
export function createSharedRateLimiter(pool: DbPool, windowMs = 60000) {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  return {
    windowSeconds: windowSec,
    async check(key: string, limit: number): Promise<SharedRateLimitDecision> {
      const bucket = 'rl:' + key + ':' + Math.floor(Date.now() / windowMs);
      const res = await pool.query<{ value: number }>(
        'INSERT INTO shared_kv (key, value, expires_at) VALUES ($1, \'1\'::jsonb, now() + make_interval(secs => $2::float8)) ' +
          'ON CONFLICT (key) DO UPDATE SET ' +
          "value = (CASE WHEN shared_kv.expires_at < now() THEN 1 ELSE (shared_kv.value #>> '{}')::int + 1 END)::jsonb, " +
          'expires_at = (CASE WHEN shared_kv.expires_at < now() THEN now() + make_interval(secs => $2::float8) ELSE shared_kv.expires_at END), ' +
          'updated_at = now() ' +
          "RETURNING (value #>> '{}')::int AS value",
        [bucket, windowSec],
      );
      const count = res.rows[0]?.value ?? 1;
      if (count <= limit) return { allowed: true, remaining: Math.max(0, limit - count), retryAfterSeconds: 0 };
      return { allowed: false, remaining: 0, retryAfterSeconds: windowSec };
    },
  };
}
