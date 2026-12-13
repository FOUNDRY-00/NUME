/**
 * Discussion domain service (Phase 5): nested comments, edit history,
 * tombstones, thread locking enforcement, subscriptions, mentions.
 */
import {
  conflictError,
  enqueueOutbox,
  forbiddenError,
  notFoundError,
  validationError,
  writeAudit,
  type DbPool,
} from '@nume/core';
import type { CommunitiesService } from '../communities/public-api.js';

export type CommentSort = "new" | "top";
const BODY_MAX = 10_000;
const MAX_DEPTH = 10;
const LIST_LIMIT_MAX = 100;

export function extractMentions(body: string): string[] {
  const matches = body.match(/(?:^|\s)@([a-zA-Z0-9_]{3,20})/g) ?? [];
  return [...new Set(matches.map((m) => m.trim().slice(1)))];
}

export interface DiscussionServiceOptions {
  communities: CommunitiesService;
}

export function createDiscussionService(pool: DbPool, options: DiscussionServiceOptions) {
  const { communities } = options;

  async function getPostRow(postId: string) {
    const res = await pool.query<{
      id: string;
      community_id: string;
      author_id: string;
      status: 'draft' | 'scheduled' | 'published' | 'locked' | 'removed' | 'archived';
    }>("SELECT id, community_id, author_id, status FROM posts WHERE id = $1", [postId]);
    return res.rows[0] ?? null;
  }

  async function requireOpenForDiscussion(postId: string) {
    const post = await getPostRow(postId);
    if (!post) throw notFoundError("Post not found");
    if (post.status !== "published") {
      throw conflictError("This thread is not open for discussion");
    }
    return post;
  }

  function toApi(row: Record<string, unknown>) {
    let body = String(row.body);
    if (row.status === "removed") body = "[removed]";
    if (row.status === "deleted") body = "[deleted]";
    return {
      id: row.id,
      postId: row.post_id,
      authorId: row.author_id,
      parentId: row.parent_id,
      body,
      depth: row.depth,
      status: row.status,
      score: Number(row.score_cached),
      replyCount: row.reply_count_cached,
      createdAt: row.created_at,
      editedAt: row.edited_at,
    };
  }

  return {
    async createComment(actorId: string, postId: string, input: { body: string; parentId?: string | null }) {
      const body = input.body.trim();
      if (body.length === 0) throw validationError("Comment body is required");
      if (body.length > BODY_MAX) throw validationError("Comment must be at most " + BODY_MAX + " characters");
      const post = await requireOpenForDiscussion(postId);
      const canView = await communities.canView(post.community_id, actorId);
      if (!canView) throw notFoundError("Post not found");
      const canPost = await communities.canPost(post.community_id, actorId);
      if (!canPost) throw forbiddenError("You cannot comment in this community");

      let depth = 0;
      if (input.parentId) {
        const parent = await pool.query<{ post_id: string; depth: number; status: string }>(
          "SELECT post_id, depth, status FROM comments WHERE id = $1",
          [input.parentId],
        );
        const parentRow = parent.rows[0];
        if (!parentRow || parentRow.post_id !== postId) throw notFoundError("Parent comment not found");
        if (parentRow.status === 'removed' || parentRow.status === 'deleted') {
          throw conflictError("Cannot reply to a deleted comment");
        }
        if (parentRow.depth >= MAX_DEPTH) {
          throw validationError("Maximum nesting depth of " + MAX_DEPTH + " reached");
        }
        depth = parentRow.depth + 1;
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          const inserted = await client.query<{ id: string; created_at: Date }>(
            'INSERT INTO comments (post_id, author_id, parent_id, body, depth) VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at',
            [postId, actorId, input.parentId ?? null, body, depth],
          );
          const commentId = inserted.rows[0]!.id;
          await client.query('UPDATE posts SET comment_count_cached = comment_count_cached + 1 WHERE id = $1', [postId]);
          if (input.parentId) {
            await client.query('UPDATE comments SET reply_count_cached = reply_count_cached + 1 WHERE id = $1', [input.parentId]);
          }
          await client.query('INSERT INTO post_subscriptions (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [postId, actorId]);
          await enqueueOutbox(client, 'comment.created', { commentId, postId, authorId: actorId, parentId: input.parentId ?? null });
          const mentions = extractMentions(body);
          for (const username of mentions) {
            const mentioned = await client.query<{ id: string }>("SELECT id FROM users WHERE username = $1", [username]);
            const target = mentioned.rows[0]?.id;
            if (target && target !== actorId) {
              await enqueueOutbox(client, 'user.mentioned', { userId: target, commentId, postId, byUserId: actorId });
            }
          }
          await writeAudit(client, { actorId, action: "comment.created", entity: "comment", entityId: commentId });
          await client.query('COMMIT');
          await client.query(
            "INSERT INTO feed_signals (user_id, community_id, engagement_score) VALUES ($1, $2, 1) " +
              "ON CONFLICT (user_id, community_id) DO UPDATE SET engagement_score = feed_signals.engagement_score + 1, updated_at = now()",
            [actorId, post.community_id],
          );
          return { commentId, createdAt: inserted.rows[0]!.created_at, depth };
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } finally {
        client.release();
      }
    },

    async listComments(
      postId: string,
      viewerId: string | null,
      options?: { sort?: CommentSort; limit?: number; parentId?: string | null; cursor?: string | null },
    ) {
    const post = await getPostRow(postId);
    if (!post) throw notFoundError("Post not found");
    const canView = await communities.canView(post.community_id, viewerId);
    if (!canView) throw notFoundError("Post not found");
    const sort = options?.sort ?? "new";
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), LIST_LIMIT_MAX);
    const params: unknown[] = [postId, limit];
    let cursorClause = "";
    if (options?.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8")) as { c: string; id: string };
        params.push(new Date(decoded.c));
        params.push(decoded.id);
        cursorClause = " AND (c.created_at, c.id) > ($3::timestamptz, $4::uuid)";
      } catch {
        throw validationError("Invalid cursor");
      }
    }
    if (options?.parentId) {
      params.push(options.parentId);
      cursorClause += " AND c.parent_id = $" + String(params.length) + "::uuid";
    }
    const order = sort === "top" ? "c.score_cached DESC, c.created_at ASC" : "c.created_at ASC";
    const res = await pool.query(
      "SELECT c.id, c.post_id, c.author_id, c.parent_id, c.body, c.depth, c.status, c.score_cached, c.reply_count_cached, c.created_at, c.edited_at " +
        "FROM comments c WHERE c.post_id = $1" + cursorClause +
        " ORDER BY " + order + " LIMIT $2",
      params,
    );
    const comments = res.rows.map((r: Record<string, unknown>) => toApi(r));
    let nextCursor: string | null = null;
    if (comments.length === limit) {
      const last = res.rows[res.rows.length - 1] as { created_at: Date; id: string };
      nextCursor = Buffer.from(JSON.stringify({ c: new Date(last.created_at).toISOString(), id: last.id }), "utf8").toString("base64url");
    }
    return { comments, nextCursor };
    },

    async updateComment(actorId: string, commentId: string, body: string) {
      const trimmed = body.trim();
      if (trimmed.length === 0) throw validationError("Comment body is required");
      if (trimmed.length > BODY_MAX) throw validationError("Comment must be at most " + BODY_MAX + " characters");
      const existing = await pool.query<{ author_id: string; body: string; status: string; post_id: string }>(
        "SELECT author_id, body, status, post_id FROM comments WHERE id = $1",
        [commentId],
      );
      const row = existing.rows[0];
      if (!row) throw notFoundError("Comment not found");
      if (row.author_id !== actorId) throw forbiddenError("Only the author can edit a comment");
      if (row.status === "removed" || row.status === "deleted") {
        throw conflictError("Cannot edit a deleted comment");
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          await client.query(
            "UPDATE comments SET body = $2, status = 'edited', edited_at = now(), updated_at = now() WHERE id = $1",
            [commentId, trimmed],
          );
          const diff = { body: { from: row.body, to: trimmed } };
          await client.query("INSERT INTO comment_edits (comment_id, editor_id, diff) VALUES ($1, $2, $3)", [commentId, actorId, diff]);
          await enqueueOutbox(client, 'comment.updated', { commentId, editorId: actorId });
          await writeAudit(client, { actorId, action: "comment.updated", entity: "comment", entityId: commentId });
          await client.query('COMMIT');
          return { updated: true };
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } finally {
        client.release();
      }
    },

    async deleteComment(actorId: string, commentId: string) {
      const existing = await pool.query<{ author_id: string; post_id: string; status: string; parent_id: string | null }>(
        "SELECT author_id, post_id, status, parent_id FROM comments WHERE id = $1",
        [commentId],
      );
      const row = existing.rows[0];
      if (!row) throw notFoundError("Comment not found");
      if (row.status === "removed" || row.status === "deleted") {
        throw conflictError("Comment is already deleted");
      }
      const post = await getPostRow(row.post_id);
      if (!post) throw notFoundError("Post not found");
      const isAuthor = row.author_id === actorId;
      const isMod = await communities.canModerate(post.community_id, actorId);
      if (!isAuthor && !isMod) throw forbiddenError("Not allowed to delete this comment");
      const newStatus = isAuthor ? "deleted" : "removed";
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          await client.query(
            "UPDATE comments SET status = $2, updated_at = now() WHERE id = $1",
            [commentId, newStatus],
          );
          await client.query('UPDATE posts SET comment_count_cached = GREATEST(comment_count_cached - 1, 0) WHERE id = $1', [row.post_id]);
          if (row.parent_id) {
            await client.query('UPDATE comments SET reply_count_cached = GREATEST(reply_count_cached - 1, 0) WHERE id = $1', [row.parent_id]);
          }
          await enqueueOutbox(client, 'comment.deleted', { commentId, deletedBy: actorId, status: newStatus });
          await writeAudit(client, { actorId, action: isAuthor ? "comment.deleted" : "comment.removed_by_moderator", entity: "comment", entityId: commentId });
          await client.query('COMMIT');
          return { deleted: true, status: newStatus };
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } finally {
        client.release();
      }
    },

    async subscribe(actorId: string, postId: string) {
      const post = await getPostRow(postId);
      if (!post) throw notFoundError("Post not found");
      const canView = await communities.canView(post.community_id, actorId);
      if (!canView) throw notFoundError("Post not found");
      await pool.query("INSERT INTO post_subscriptions (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [postId, actorId]);
      return { subscribed: true };
    },

    async unsubscribe(actorId: string, postId: string) {
      await pool.query("DELETE FROM post_subscriptions WHERE post_id = $1 AND user_id = $2", [postId, actorId]);
      return { subscribed: false };
    },
  };
}

export type DiscussionService = ReturnType<typeof createDiscussionService>;
