/**
 * AI moderation (Phase 21): consumes post.created/comment.created outbox
 * events, scores the text with the Phase 21 heuristic classifier, stores
 * the verdict on the row and auto-files an anonymous report into the
 * moderator queue at/above the runtime review threshold. The classifier
 * never removes content; removal stays a human decision.
 */
import { classifySpam, type DbPool, type OutboxEvent, type OutboxHandler } from '@nume/core';

async function spamEnabled(pool: DbPool): Promise<boolean> {
  const res = await pool.query<{ value: boolean }>(
    "SELECT value FROM platform_config WHERE key = 'spam_moderation_enabled'",
  );
  return res.rows.length === 0 || res.rows[0]?.value !== false;
}

async function thresholdOf(pool: DbPool, key: string, fallback: number): Promise<number> {
  const res = await pool.query<{ value: unknown }>('SELECT value FROM platform_config WHERE key = $1', [key]);
  const raw = res.rows[0]?.value;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
}

async function autoReport(
  pool: DbPool,
  targetType: 'post' | 'comment',
  targetId: string,
  communityId: string,
  score: number,
  reasons: string[],
): Promise<void> {
  const dup = await pool.query(
    "SELECT 1 FROM content_reports WHERE target_type = $1 AND target_id = $2 AND source = 'auto' AND status = 'open' LIMIT 1",
    [targetType, targetId],
  );
  if (dup.rows[0]) return;
  const details = 'Automated spam classifier: score=' + score.toFixed(2) + ' reasons=' + reasons.join(', ');
  await pool.query(
    "INSERT INTO content_reports (community_id, target_type, target_id, reporter_id, reason, details, source) " +
      "VALUES ($1, $2, $3, NULL, 'spam', $4, 'auto')",
    [communityId, targetType, targetId, details.slice(0, 2000)],
  );
}

export function createSpamHandlers(pool: DbPool): Record<string, OutboxHandler> {
  return {
    'post.created': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { postId?: string };
      if (!p.postId) return;
      if (!(await spamEnabled(pool))) return;
      const res = await pool.query<{ title: string; body: string | null; community_id: string; author_since: Date }>(
        'SELECT p.title, p.body, p.community_id, u.created_at AS author_since FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = $1',
        [p.postId],
      );
      const row = res.rows[0];
      if (!row) return;
      const ageDays = (Date.now() - new Date(row.author_since).getTime()) / 86400000;
      const verdict = classifySpam({ text: String(row.title) + '\n' + String(row.body ?? ''), authorAccountAgeDays: ageDays });
      await pool.query(
        'UPDATE posts SET spam_score = $2, spam_reasons = $3::jsonb, updated_at = now() WHERE id = $1',
        [p.postId, verdict.score, JSON.stringify(verdict.reasons)],
      );
      const reviewAt = await thresholdOf(pool, 'spam_review_threshold', 0.5);
      if (verdict.score >= reviewAt) {
        await autoReport(pool, 'post', p.postId, row.community_id, verdict.score, verdict.reasons);
      }
    },
    'comment.created': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { commentId?: string };
      if (!p.commentId) return;
      if (!(await spamEnabled(pool))) return;
      const res = await pool.query<{ body: string; community_id: string; author_since: Date }>(
        'SELECT c.body, po.community_id, u.created_at AS author_since FROM comments c ' +
          'JOIN posts po ON po.id = c.post_id JOIN users u ON u.id = c.author_id WHERE c.id = $1',
        [p.commentId],
      );
      const row = res.rows[0];
      if (!row) return;
      const ageDays = (Date.now() - new Date(row.author_since).getTime()) / 86400000;
      const verdict = classifySpam({ text: String(row.body ?? ''), authorAccountAgeDays: ageDays });
      await pool.query(
        'UPDATE comments SET spam_score = $2, spam_reasons = $3::jsonb, updated_at = now() WHERE id = $1',
        [p.commentId, verdict.score, JSON.stringify(verdict.reasons)],
      );
      const reviewAt = await thresholdOf(pool, 'spam_review_threshold', 0.5);
      if (verdict.score >= reviewAt) {
        await autoReport(pool, 'comment', p.commentId, row.community_id, verdict.score, verdict.reasons);
      }
    },
  };
}
