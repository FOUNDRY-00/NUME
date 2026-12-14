/**
 * Autonomous trust (Phase 25): event-driven recomputation. Every post,
 * comment and follow event re-runs the Phase 18 pure scorer for the
 * affected user; changes are journaled to trust_events and broadcast as
 * trust.updated outbox events. Fully explainable via GET /api/v1/me/trust.
 */
import { computeTrustScore, enqueueOutbox, type DbPool, type OutboxEvent, type OutboxHandler } from '@nume/core';

export function createTrustHandlers(pool: DbPool): Record<string, OutboxHandler> {
  async function recompute(userId: string): Promise<void> {
    if (!userId) return;
    const res = await pool.query<{
      created_at: Date;
      email_verified_at: Date | null;
      contribution_score: string | number;
      email: string;
      username: string;
    }>(
      'SELECT u.created_at, u.email_verified_at, u.email::text AS email, u.username::text AS username, p.contribution_score ' +
        'FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1',
      [userId],
    );
    const row = res.rows[0];
    if (!row) return;
    const removed = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM posts WHERE author_id = $1 AND status = 'removed' AND updated_at > now() - interval '90 days'",
      [userId],
    );
    const failed = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM login_attempts WHERE identifier IN ($1, $2) AND success = false AND created_at > now() - interval '90 days'",
      [row.email, row.username],
    );
    const modActions = await pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM moderation_actions WHERE target_type = 'user' AND target_id = $1 AND created_at > now() - interval '90 days'",
      [userId],
    );
    const signals = {
      accountAgeDays: (Date.now() - new Date(row.created_at).getTime()) / 86400000,
      emailVerified: row.email_verified_at !== null,
      contributionScore: Number(row.contribution_score ?? 0),
      removedPosts90d: Number(removed.rows[0]?.n ?? '0'),
      failedLogins90d: Number(failed.rows[0]?.n ?? '0'),
      moderationActions90d: Number(modActions.rows[0]?.n ?? '0'),
    };
    const result = computeTrustScore(signals);
    const previous = await pool.query<{ score: number; band: string }>('SELECT score, band FROM user_trust WHERE user_id = $1', [userId]);
    const changed = !previous.rows[0] || previous.rows[0].score !== result.score || previous.rows[0].band !== result.band;
    await pool.query(
      'INSERT INTO user_trust (user_id, score, band, signals, computed_at) VALUES ($1, $2, $3, $4::jsonb, now()) ' +
        'ON CONFLICT (user_id) DO UPDATE SET score = $2, band = $3, signals = $4::jsonb, computed_at = now()',
      [userId, result.score, result.band, JSON.stringify(signals)],
    );
    await pool.query("INSERT INTO trust_events (user_id, score, band, changed, source) VALUES ($1, $2, $3, $4, 'event')", [
      userId,
      result.score,
      result.band,
      changed,
    ]);
    if (changed) {
      await enqueueOutbox(pool, 'trust.updated', { userId, score: result.score, band: result.band });
    }
  }

  return {
    'post.created': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { authorId?: string };
      await recompute(String(p.authorId ?? ''));
    },
    'comment.created': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { authorId?: string };
      await recompute(String(p.authorId ?? ''));
    },
    'user.followed': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { followeeId?: string };
      await recompute(String(p.followeeId ?? ''));
    },
  };
}
