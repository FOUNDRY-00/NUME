/**
 * Notifications (Phase 10): per-user inbox, unread state, preferences.
 * Rows are projected from outbox events by the worker; this module owns
 * the read-side API and per-user preferences.
 */
import { validationError, type DbPool } from "@nume/core";

export interface NotificationPrefs {
  mentions: boolean;
  replies: boolean;
  follows: boolean;
  moderation: boolean;
}

const PREF_KEYS: (keyof NotificationPrefs)[] = ["mentions", "replies", "follows", "moderation"];

export function parsePrefsPatch(raw: unknown): Partial<NotificationPrefs> {
  const patch: Partial<NotificationPrefs> = {};
  const body = (raw ?? {}) as Record<string, unknown>;
  let touched = 0;
  for (const key of PREF_KEYS) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") throw validationError(key + " must be a boolean");
    patch[key] = body[key] as boolean;
    touched += 1;
  }
  if (touched === 0) throw validationError("At least one preference must be provided");
  return patch;
}

export function createNotificationsService(pool: DbPool) {
  return {
    async getPrefs(userId: string): Promise<NotificationPrefs> {
      const res = await pool.query<{ mentions: boolean; replies: boolean; follows: boolean; moderation: boolean }>(
        "SELECT mentions, replies, follows, moderation FROM notification_prefs WHERE user_id = $1",
        [userId],
      );
      const row = res.rows[0];
      return { mentions: row?.mentions ?? true, replies: row?.replies ?? true, follows: row?.follows ?? true, moderation: row?.moderation ?? true };
    },

    async setPrefs(userId: string, patch: Partial<NotificationPrefs>): Promise<NotificationPrefs> {
      await pool.query(
        "INSERT INTO notification_prefs (user_id, mentions, replies, follows, moderation) " +
          "VALUES ($1, COALESCE($2, true), COALESCE($3, true), COALESCE($4, true), COALESCE($5, true)) " +
          "ON CONFLICT (user_id) DO UPDATE SET mentions = COALESCE($2, notification_prefs.mentions), " +
          "replies = COALESCE($3, notification_prefs.replies), follows = COALESCE($4, notification_prefs.follows), " +
          "moderation = COALESCE($5, notification_prefs.moderation), updated_at = now()",
        [userId, patch.mentions ?? null, patch.replies ?? null, patch.follows ?? null, patch.moderation ?? null],
      );
      return this.getPrefs(userId);
    },

    async list(userId: string, opts: { unreadOnly?: boolean; limit?: number; offset?: number } = {}) {
      const unreadOnly = opts.unreadOnly === true;
      const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 25)) || 25, 1), 50);
      const offset = Math.max(Math.trunc(Number(opts.offset ?? 0)) || 0, 0);
      const res = await pool.query(
        "SELECT n.id, n.type, n.actor_id, n.post_id, n.comment_id, n.community_id, n.data, n.read_at, n.created_at, " +
          "au.username::text AS actor_username, p.title AS post_title, c.slug AS community_slug " +
          "FROM notifications n " +
          "LEFT JOIN users au ON au.id = n.actor_id " +
          "LEFT JOIN posts p ON p.id = n.post_id " +
          "LEFT JOIN communities c ON c.id = n.community_id " +
          "WHERE n.user_id = $1 AND ($2::boolean = false OR n.read_at IS NULL) " +
          "ORDER BY n.created_at DESC LIMIT $3 OFFSET $4",
        [userId, unreadOnly, limit, offset],
      );
      const notifications = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        type: r.type,
        actorUsername: r.actor_username,
        postId: r.post_id,
        commentId: r.comment_id,
        communitySlug: r.community_slug,
        postTitle: r.post_title,
        data: r.data,
        read: r.read_at !== null && r.read_at !== undefined,
        createdAt: r.created_at,
      }));
      return { notifications };
    },

    async unreadCount(userId: string): Promise<number> {
      const res = await pool.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL",
        [userId],
      );
      const row = res.rows[0] as { count: string } | undefined;
      return row ? Number(row.count) : 0;
    },

    async markRead(userId: string, ids: string[]): Promise<{ marked: number }> {
      if (ids.length === 0) {
        const all = await pool.query(
          "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL",
          [userId],
        );
        return { marked: all.rowCount ?? 0 };
      }
      const res = await pool.query(
        "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::uuid[])",
        [userId, ids],
      );
      return { marked: res.rowCount ?? 0 };
    },
  };
}

export type NotificationsService = ReturnType<typeof createNotificationsService>;
