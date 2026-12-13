/**
 * Developer API domain service (Phase 14).
 * API key lifecycle, key authentication, per-tier rate limits,
 * daily usage accounting.
 */
import {
  notFoundError,
  rateLimitedError,
  validationError,
  writeAudit,
  type DbPool,
} from "@nume/core";
import { generateToken, hashToken } from '../identity/public-api.js';

export const TIER_LIMITS = {
  standard: { perMinute: 60, daily: 10000 },
  elevated: { perMinute: 300, daily: 100000 },
  internal: { perMinute: 1200, daily: 1000000 },
} as const;

export type ApiTier = keyof typeof TIER_LIMITS;

export const API_KEY_PREFIX = 'nume_';

export function limitsForTier(tier: string) {
  const limits = (TIER_LIMITS as Record<string, { perMinute: number; daily: number }>)[tier];
  return limits ?? TIER_LIMITS.standard;
}

export function createDeveloperService(pool: DbPool, limiter: { check(key: string, limit: number): { allowed: boolean; remaining: number; retryAfterSeconds: number } }) {
  function validTier(tier: string): tier is ApiTier {
    return tier === 'standard' || tier === 'elevated' || tier === 'internal';
  }

  return {
    async createKey(userId: string, name: string) {
      const trimmed = name.trim();
      if (trimmed.length < 1 || trimmed.length > 100) {
        throw validationError("Key name must be 1-100 characters");
      }
      const plaintext = API_KEY_PREFIX + generateToken();
      const res = await pool.query<{ id: string; tier: string }>(
        "INSERT INTO api_keys (user_id, name, key_hash, key_prefix) VALUES ($1, $2, $3, $4) RETURNING id, tier",
        [userId, trimmed, hashToken(plaintext), plaintext.slice(0, 10)],
      );
      const row = res.rows[0];
      await writeAudit(pool, { actorId: userId, action: 'api_key.created', entity: 'api_key', entityId: row.id, meta: { name: trimmed } });
      // The plaintext key is returned exactly once and never stored.
      return { id: row.id, name: trimmed, tier: row.tier, key: plaintext };
    },

    async listKeys(userId: string) {
      const res = await pool.query<Record<string, unknown>>('SELECT id, name, key_prefix, tier, status, last_used_at, expires_at, created_at FROM api_keys WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
      return {
        keys: res.rows.map((r) => ({
          id: r.id,
          name: r.name,
          prefix: r.key_prefix,
          tier: r.tier,
          status: r.status,
          lastUsedAt: r.last_used_at,
          expiresAt: r.expires_at,
          createdAt: r.created_at,
        })),
      };
    },

    async revokeKey(userId: string, keyId: string) {
      const res = await pool.query("UPDATE api_keys SET status = 'revoked', revoked_at = now() WHERE id = $1 AND user_id = $2 AND status = 'active' RETURNING id", [keyId, userId]);
      if (res.rows.length === 0) throw notFoundError("API key not found");
      await writeAudit(pool, { actorId: userId, action: 'api_key.revoked', entity: 'api_key', entityId: keyId });
      return { revoked: true };
    },

    async resolveKey(plaintext: string) {
      if (!plaintext.startsWith(API_KEY_PREFIX)) return null;
      const res = await pool.query<{
        id: string; user_id: string; name: string; tier: string; expires_at: Date | null;
        username: string; user_status: string;
      }>(
        "SELECT k.id, k.user_id, k.name, k.tier, k.expires_at, u.username, u.status AS user_status " +
        "FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = $1 AND k.status = 'active' LIMIT 1",
        [hashToken(plaintext)],
      );
      const row = res.rows[0];
      if (!row) return null;
      if (row.user_status !== 'active') return null;
      if (row.expires_at !== null && row.expires_at.getTime() < Date.now()) return null;
      await pool.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.id]);
      return {
        key: { id: row.id, userId: row.user_id, name: row.name, tier: row.tier },
        user: { id: row.user_id, username: row.username },
      };
    },

    async recordUsage(keyId: string): Promise<number> {
      const res = await pool.query<{ request_count: number }>(
        "INSERT INTO api_key_usage (key_id, day, request_count) VALUES ($1, current_date, 1) " +
        "ON CONFLICT (key_id, day) DO UPDATE SET request_count = api_key_usage.request_count + 1 " +
        "RETURNING request_count",
        [keyId],
      );
      return Number(res.rows[0].request_count);
    },

    async checkRate(keyId: string, tier: string) {
      const limits = limitsForTier(tier);
      const window = limiter.check(keyId, limits.perMinute);
      if (!window.allowed) throw rateLimitedError(window.retryAfterSeconds);
      const usedToday = await this.recordUsage(keyId);
      if (usedToday > limits.daily) throw rateLimitedError(86400);
      return { limits, remaining: window.remaining };
    },

    async usage(userId: string, keyId: string, days = 7) {
      const owned = await pool.query('SELECT id FROM api_keys WHERE id = $1 AND user_id = $2', [keyId, userId]);
      if (owned.rows.length === 0) throw notFoundError("API key not found");
      const res = await pool.query<{ day: Date; request_count: number }>('SELECT day, request_count FROM api_key_usage WHERE key_id = $1 AND day > current_date - $2::int ORDER BY day', [keyId, Math.min(Math.max(days, 1), 90)]);
      return { usage: res.rows.map((r) => ({ day: r.day, count: Number(r.request_count) })) };
    },

    async setTier(keyId: string, tier: string) {
      if (!validTier(tier)) throw validationError("tier must be standard, elevated or internal");
      const res = await pool.query("UPDATE api_keys SET tier = $2 WHERE id = $1 AND status = 'active' RETURNING id, user_id, name, tier", [keyId, tier]);
      if (res.rows.length === 0) throw notFoundError("API key not found");
      return { id: res.rows[0].id, userId: res.rows[0].user_id, name: res.rows[0].name, tier: res.rows[0].tier };
    },
  };
}

export type DeveloperService = ReturnType<typeof createDeveloperService>;
