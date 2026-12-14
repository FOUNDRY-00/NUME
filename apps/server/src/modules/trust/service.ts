/**
 * Trust service (Phase 18). Computes signals from operational tables and
 * caches the resulting band in user_trust with a 1-hour TTL (lazy
 * recomputation; event-driven recomputation is future work).
 */
import { computeTrustScore, notFoundError, type DbPool } from "@nume/core";

const TRUST_TTL_MS = 60 * 60 * 1000;

export function createTrustService(pool: DbPool) {
  async function signalsOf(userId: string) {
    const u = await pool.query<{ created_at: Date; email_verified_at: Date | null }>('SELECT created_at, email_verified_at FROM users WHERE id = $1', [userId]);
    if (!u.rows[0]) throw notFoundError("User not found");
    const score = await pool.query<{ cs: string }>('SELECT contribution_score::text AS cs FROM profiles WHERE user_id = $1', [userId]);
    const removed = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM posts WHERE author_id = $1 AND status = 'removed' AND created_at > now() - interval '90 days'",
      [userId],
    );
    const fails = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM login_attempts WHERE identifier = (SELECT email::text FROM users WHERE id = $1) AND success = false AND created_at > now() - interval '90 days'",
      [userId],
    );
    const actions = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM moderation_actions WHERE target_id = $1 AND target_type = 'user' AND created_at > now() - interval '90 days'",
      [userId],
    );
    const days = Math.floor((Date.now() - u.rows[0].created_at.getTime()) / 86400000);
    return {
      accountAgeDays: days,
      emailVerified: u.rows[0].email_verified_at !== null,
      contributionScore: Number(score.rows[0]?.cs ?? 0),
      removedPosts90d: Number(removed.rows[0]?.n ?? 0),
      failedLogins90d: Number(fails.rows[0]?.n ?? 0),
      moderationActions90d: Number(actions.rows[0]?.n ?? 0),
    };
  }

  async function recompute(userId: string) {
    const signals = await signalsOf(userId);
    const result = computeTrustScore(signals);
    await pool.query('INSERT INTO user_trust (user_id, score, band, signals, computed_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (user_id) DO UPDATE SET score = $2, band = $3, signals = $4, computed_at = now()', [userId, result.score, result.band, signals]);
    return { ...result, signals, computedAt: new Date() };
  }

  async function rolesOf(userId: string): Promise<string[]> {
    const res = await pool.query<{ role: string }>("SELECT role FROM platform_roles WHERE user_id = $1", [userId]);
    return res.rows.map((r) => r.role);
  }

  return {
    rolesOf,
    recompute,

    async get(userId: string) {
      const existing = await pool.query<{ score: number; band: string; signals: Record<string, unknown>; computed_at: Date }>('SELECT score, band, signals, computed_at FROM user_trust WHERE user_id = $1', [userId]);
      const row = existing.rows[0];
      if (row && Date.now() - row.computed_at.getTime() < TRUST_TTL_MS) {
        return { score: Number(row.score), band: row.band, signals: row.signals, computedAt: row.computed_at };
      }
      return recompute(userId);
    },

    /** Phase 25: explainable trust history (autonomous recomputations). */
    async history(userId: string, limit = 20) {
      const res = await pool.query<{ id: string; score: number; band: string; changed: boolean; source: string; created_at: Date }>(
        'SELECT id, score, band, changed, source, created_at FROM trust_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
        [userId, Math.min(Math.max(limit, 1), 100)],
      );
      return {
        events: res.rows.map((r) => ({
          id: r.id,
          score: Number(r.score),
          band: r.band,
          changed: r.changed,
          source: r.source,
          createdAt: r.created_at,
        })),
      };
    },
  };
}

export type TrustService = ReturnType<typeof createTrustService>;
