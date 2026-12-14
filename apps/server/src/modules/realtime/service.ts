/**
 * Real-time layer (Phase 20). Notifications (Phase 10) are the event
 * source; the SSE stream polls per-user with a created_at cursor, which
 * keeps the transport dependency-free and multi-node-safe (no shared
 * in-memory bus required). Heartbeats keep proxies from idling out.
 */
import type { DbPool } from "@nume/core";

export interface RealtimeEvent {
  id: string;
  type: string;
  actorId: string | null;
  postId: string | null;
  commentId: string | null;
  communityId: string | null;
  data: unknown;
  createdAt: string;
}

export function createRealtimeService(pool: DbPool) {
  return {
    async latestNotification(userId: string): Promise<{ id: string | null; since: string | null }> {
      const res = await pool.query<{ id: string; created_at: Date }>(
        "SELECT id, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1",
        [userId],
      );
      const row = res.rows[0];
      return row
        ? { id: row.id, since: new Date(row.created_at).toISOString() }
        : { id: null, since: null };
    },

    async listSince(userId: string, since: Date | null, limit = 50): Promise<{ events: RealtimeEvent[] }> {
      const params: unknown[] = [userId];
      let where = " WHERE user_id = $1 ";
      if (since) {
        params.push(since.toISOString());
        where += " AND created_at > $" + params.length + "::timestamptz ";
      }
      params.push(Math.min(Math.max(limit, 1), 100));
      const res = await pool.query(
        "SELECT id, type, actor_id, post_id, comment_id, community_id, data, created_at FROM notifications" +
          where + " ORDER BY created_at ASC, id ASC LIMIT $" + params.length,
        params,
      );
      return {
        events: res.rows.map((r: Record<string, unknown>) => ({
          id: String(r.id),
          type: String(r.type),
          actorId: (r.actor_id as string) ?? null,
          postId: (r.post_id as string) ?? null,
          commentId: (r.comment_id as string) ?? null,
          communityId: (r.community_id as string) ?? null,
          data: r.data,
          createdAt: new Date(r.created_at as Date).toISOString(),
        })),
      };
    },
  };
}

export type RealtimeService = ReturnType<typeof createRealtimeService>;
