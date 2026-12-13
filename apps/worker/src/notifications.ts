/**
 * Notification projector (Phase 10): consumes outbox domain events and
 * writes notification rows. Runs inside the worker; never self-notifies.
 */
import type { DbPool, OutboxHandler, OutboxEvent } from '@nume/core';

async function prefsEnabled(pool: DbPool, userId: string, kind: "mentions" | "replies" | "follows" | "moderation"): Promise<boolean> {
  const res = await pool.query<{ mentions: boolean; replies: boolean; follows: boolean; moderation: boolean }>(
    'SELECT mentions, replies, follows, moderation FROM notification_prefs WHERE user_id = $1',
    [userId],
  );
  const row = res.rows[0];
  if (!row) return true;
  return row[kind] === true;
}

interface InsertInput {
  userId: string;
  type: string;
  actorId?: string | null;
  postId?: string | null;
  commentId?: string | null;
  communityId?: string | null;
  data?: Record<string, unknown>;
}

async function insertNotification(pool: DbPool, input: InsertInput): Promise<void> {
  if (!input.userId) return;
  if (input.actorId && input.actorId === input.userId) return; // never self-notify
  await pool.query(
    'INSERT INTO notifications (user_id, type, actor_id, post_id, comment_id, community_id, data) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [input.userId, input.type, input.actorId ?? null, input.postId ?? null, input.commentId ?? null, input.communityId ?? null, input.data ?? {}],
  );
}

export function createNotificationHandlers(pool: DbPool): Record<string, OutboxHandler> {
  return {
    'user.mentioned': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { userId?: string; commentId?: string; postId?: string; byUserId?: string };
      if (!p.userId) return;
      if (!(await prefsEnabled(pool, p.userId, 'mentions'))) return;
      await insertNotification(pool, { userId: p.userId, type: "mention", actorId: p.byUserId ?? null, postId: p.postId ?? null, commentId: p.commentId ?? null });
    },

    'comment.created': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { commentId?: string; postId?: string; authorId?: string; parentId?: string | null };
      if (!p.parentId || !p.authorId) return;
      const parent = await pool.query<{ author_id: string }>('SELECT author_id FROM comments WHERE id = $1', [p.parentId]);
      const row = parent.rows[0];
      if (!row) return;
      if (!(await prefsEnabled(pool, row.author_id, 'replies'))) return;
      await insertNotification(pool, { userId: row.author_id, type: "reply", actorId: p.authorId, postId: p.postId ?? null, commentId: p.commentId ?? null });
    },

    'user.followed': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { followerId?: string; followeeId?: string };
      if (!p.followeeId || !p.followerId) return;
      if (!(await prefsEnabled(pool, p.followeeId, 'follows'))) return;
      await insertNotification(pool, { userId: p.followeeId, type: "follow", actorId: p.followerId });
    },

    'moderation.action': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { actionId?: string; communityId?: string; action?: string; targetType?: string; targetId?: string; actorId?: string };
      if (!p.targetId || !p.targetType) return;
      let affectedUserId: string | null = null;
      let postId: string | null = null;
      let commentId: string | null = null;
      if (p.targetType === "user") {
        affectedUserId = p.targetId;
      } else if (p.targetType === "post") {
        const r = await pool.query<{ author_id: string }>('SELECT author_id FROM posts WHERE id = $1', [p.targetId]);
        affectedUserId = r.rows[0]?.author_id ?? null;
        postId = p.targetId;
      } else {
        const r = await pool.query<{ author_id: string }>('SELECT author_id FROM comments WHERE id = $1', [p.targetId]);
        affectedUserId = r.rows[0]?.author_id ?? null;
        commentId = p.targetId;
      }
      if (!affectedUserId) return;
      if (!(await prefsEnabled(pool, affectedUserId, 'moderation'))) return;
      await insertNotification(pool, {
        userId: affectedUserId,
        type: "moderation_action",
        actorId: p.actorId ?? null,
        postId,
        commentId,
        communityId: p.communityId ?? null,
        data: { action: p.action ?? null, actionId: p.actionId ?? null },
      });
    },

    'moderation.appeal.decided': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { appealId?: string; communityId?: string; decision?: string };
      if (!p.appealId) return;
      const r = await pool.query<{ appellant_id: string }>('SELECT appellant_id FROM moderation_appeals WHERE id = $1', [p.appealId]);
      const row = r.rows[0];
      if (!row) return;
      if (!(await prefsEnabled(pool, row.appellant_id, 'moderation'))) return;
      await insertNotification(pool, {
        userId: row.appellant_id,
        type: "appeal_decided",
        communityId: p.communityId ?? null,
        data: { decision: p.decision ?? null, appealId: p.appealId },
      });
    },
  };
}
