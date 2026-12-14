/**
 * Content domain service (Phase 5): posts, lifecycle, polls.
 * Community authorization is delegated to the communities module via its
 * public API; media-backed post types arrive with the media module (Phase 11).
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
import type { MediaService } from '../media/public-api.js';

export type PostType = "text" | "link" | "poll" | "image" | "video" | "gallery";
export type PostStatus = "draft" | "scheduled" | "published" | "locked" | "removed" | "archived";

const TITLE_MAX = 300;
const BODY_MAX = 40_000;
const LIST_LIMIT_MAX = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validatePostInput(input: {
  type: PostType;
  title: string;
  body?: string;
  url?: string | null;
  pollOptions?: string[] | null;
  mediaIds?: string[] | null;
}): void {
  const title = input.title.trim();
  if (title.length < 1 || title.length > TITLE_MAX) {
    throw validationError("Title must be 1-" + TITLE_MAX + " characters");
  }
  const body = input.body ?? "";
  if (body.length > BODY_MAX) throw validationError("Body must be at most " + BODY_MAX + " characters");
  if (input.type === "link") {
    const url = input.url ?? "";
    if (!/^https:\/\//.test(url)) throw validationError("Link posts require an https:// URL");
  }
  if (input.type === "text" && body.trim().length === 0) {
    throw validationError("Text posts require a body");
  }
  if (input.type === "poll") {
    const options = (input.pollOptions ?? []).map((o) => o.trim());
    if (options.length < 2 || options.length > 10) {
      throw validationError("Polls require between 2 and 10 options");
    }
    if (options.some((o) => o.length === 0 || o.length > 100)) {
      throw validationError("Poll options must be 1-100 characters");
    }
  }
  const MEDIA_TYPES: PostType[] = ["image", "video", "gallery"];
  const mediaIds = input.mediaIds ?? [];
  if (MEDIA_TYPES.includes(input.type)) {
    if (mediaIds.length < 1 || mediaIds.length > 10) {
      throw validationError("Media posts require between 1 and 10 media attachments (upload via /api/v1/media)");
    }
    if (mediaIds.some((id) => !UUID_RE.test(id))) throw validationError("mediaIds must be valid uuids");
    if ((input.type === "image" || input.type === "video") && mediaIds.length !== 1) {
      throw validationError("Image and video posts require exactly 1 media attachment");
    }
  } else if (mediaIds.length > 0) {
    throw validationError("mediaIds are only allowed on image, video and gallery posts");
  }
}

export function buildDiff(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const diff: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      diff[key] = { from: before[key] ?? null, to: after[key] ?? null };
    }
  }
  return diff;
}

export interface ContentServiceOptions {
  communities: CommunitiesService;
  media?: MediaService;
}

export function createContentService(pool: DbPool, options: ContentServiceOptions) {
  const { communities, media } = options;

  async function getPostRow(postId: string) {
    const res = await pool.query<{
      id: string;
      community_id: string;
      author_id: string;
      type: PostType;
      title: string;
      body: string;
      url: string | null;
      nsfw: boolean;
      spoiler: boolean;
      status: PostStatus;
      published_at: Date | null;
      scheduled_for: Date | null;
      edited_at: Date | null;
      score_cached: string;
      comment_count_cached: number;
      created_at: Date;
    }>("SELECT * FROM posts WHERE id = $1", [postId]);
    return res.rows[0] ?? null;
  }

  async function requireVisiblePost(postId: string, viewerId: string | null) {
    const post = await getPostRow(postId);
    if (!post) throw notFoundError("Post not found");
    const canView = await communities.canView(post.community_id, viewerId);
    if (!canView) throw notFoundError("Post not found");
    const restricted = post.status === "draft" || post.status === "scheduled" || post.status === "removed";
    if (restricted && post.author_id !== viewerId) throw notFoundError("Post not found");
    return post;
  }

  async function requireModerator(communityId: string, actorId: string): Promise<void> {
    const can = await communities.canModerate(communityId, actorId);
    if (!can) throw forbiddenError("Moderator role required");
  }

  function toApi(row: NonNullable<Awaited<ReturnType<typeof getPostRow>>>) {
    return {
      id: row.id,
      communityId: row.community_id,
      authorId: row.author_id,
      type: row.type,
      title: row.title,
      body: row.body,
      url: row.url,
      nsfw: row.nsfw,
      spoiler: row.spoiler,
      status: row.status,
      publishedAt: row.published_at,
      scheduledFor: row.scheduled_for,
      editedAt: row.edited_at,
      score: Number(row.score_cached),
      commentCount: row.comment_count_cached,
      createdAt: row.created_at,
    };
  }

  return {
    async createPost(actorId: string, input: {
      communitySlug: string;
      type: PostType;
      title: string;
      body?: string;
      url?: string | null;
      pollOptions?: string[] | null;
      mediaIds?: string[] | null;
      nsfw?: boolean;
      spoiler?: boolean;
      status?: "draft" | "scheduled" | "published";
      scheduledFor?: string | null;
    }) {
      validatePostInput(input);
      const communityId = await communities.getCommunityIdBySlug(input.communitySlug);
      if (!communityId) throw notFoundError("Community not found");
      const canPost = await communities.canPost(communityId, actorId);
      if (!canPost) throw forbiddenError("You cannot post in this community");
      // Phase 18: trust gate - restricted accounts cannot post links.
      if (input.url) {
        const band = await pool.query<{ band: string }>('SELECT band FROM user_trust WHERE user_id = $1', [actorId]);
        if (band.rows[0] && band.rows[0].band === 'restricted') {
          throw forbiddenError("Your account is restricted from posting links. Participate constructively to build trust.");
        }
      }
      const isMediaPost = input.type === "image" || input.type === "video" || input.type === "gallery";
      const postMediaIds = input.mediaIds ?? [];
      if (isMediaPost) {
        if (!media) throw validationError("Media pipeline is not configured on this server");
        await media.assertUsableMedia(actorId, postMediaIds);
      }

      let status: PostStatus = "published";
      let scheduledFor: Date | null = null;
      let publishedAt: Date | null = new Date();
      if (input.status === "draft") {
        status = "draft";
        publishedAt = null;
      } else if (input.status === "scheduled") {
        const when = input.scheduledFor ? new Date(input.scheduledFor) : null;
        if (!when || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
          throw validationError("Scheduled posts require a future scheduledFor timestamp");
        }
        status = "scheduled";
        scheduledFor = when;
        publishedAt = null;
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          const inserted = await client.query<{ id: string }>(
            'INSERT INTO posts (community_id, author_id, type, title, body, url, nsfw, spoiler, status, published_at, scheduled_for) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id',
            [
              communityId,
              actorId,
              input.type,
              input.title.trim(),
              input.body ?? "",
              input.url ?? null,
              input.nsfw ?? false,
              input.spoiler ?? false,
              status,
              publishedAt,
              scheduledFor,
            ],
          );
          const postId = inserted.rows[0]!.id;
          if (input.type === "poll") {
            const opts = (input.pollOptions ?? []).map((o) => o.trim());
            for (let i = 0; i < opts.length; i++) {
              await client.query('INSERT INTO poll_options (post_id, ordinal, text) VALUES ($1, $2, $3)', [postId, i, opts[i]]);
            }
          }
          if (isMediaPost) {
            for (let i = 0; i < postMediaIds.length; i++) {
              await client.query('INSERT INTO post_media (post_id, media_id, ordinal) VALUES ($1, $2, $3)', [postId, postMediaIds[i], i]);
            }
          }
          await enqueueOutbox(client, 'post.created', { postId, communityId, authorId: actorId, type: input.type, status });
          await writeAudit(client, { actorId, action: "post.created", entity: "post", entityId: postId });
          await client.query('COMMIT');
          return { postId, status };
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } finally {
        client.release();
      }
    },

    /** Promotes due scheduled posts; called opportunistically on list reads. */
    async promoteScheduledPosts(): Promise<number> {
      const res = await pool.query<{ id: string }>(
        "UPDATE posts SET status = 'published', published_at = scheduled_for, updated_at = now() WHERE status = 'scheduled' AND scheduled_for <= now() RETURNING id",
      );
      return res.rows.length;
    },

    async getPost(postId: string, viewerId: string | null) {
      const post = await requireVisiblePost(postId, viewerId);
      const base = toApi(post);
      if (post.type === "image" || post.type === "video" || post.type === "gallery") {
        return { ...base, media: await this.getPostMedia(postId) };
      }
      if (post.type === "poll") {
        const poll = await this.getPoll(postId, viewerId);
        return { ...base, poll };
      }
      return base;
    },

    async getPostMedia(postId: string) {
      const res = await pool.query<{ media_id: string; mime: string; byte_size: string | number }>(
        "SELECT pm.media_id, mf.mime, mf.byte_size FROM post_media pm JOIN media_files mf ON mf.id = pm.media_id WHERE pm.post_id = $1 AND mf.status = 'ready' ORDER BY pm.ordinal",
        [postId],
      );
      return res.rows.map((r) => ({ id: r.media_id, mime: r.mime, byteSize: Number(r.byte_size) }));
    },

    async listCommunityPosts(
      slug: string,
      viewerId: string | null,
      options?: { sort?: "new" | "top" | "hot"; limit?: number; cursor?: string | null },
    ) {
      await this.promoteScheduledPosts();
      const communityId = await communities.getCommunityIdBySlug(slug);
      if (!communityId) throw notFoundError("Community not found");
      const canView = await communities.canView(communityId, viewerId);
      if (!canView) throw notFoundError("Community not found");
      const sort = options?.sort ?? "new";
      const limit = Math.min(Math.max(options?.limit ?? 20, 1), LIST_LIMIT_MAX);
      const params: unknown[] = [communityId, limit];
      let cursorClause = "";
      if (options?.cursor) {
        try {
          const decoded = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8")) as { p: string; id: string };
          params.push(new Date(decoded.p));
          params.push(decoded.id);
          cursorClause = " AND (p.published_at, p.id) < ($3::timestamptz, $4::uuid)";
        } catch {
          throw validationError("Invalid cursor");
        }
      }
      const order = sort === "top" || sort === "hot" ? "p.score_cached DESC, p.published_at DESC" : "p.published_at DESC";
      const res = await pool.query(
        "SELECT p.id, p.community_id, p.author_id, p.type, p.title, p.body, p.url, p.nsfw, p.spoiler, p.status, p.published_at, p.scheduled_for, p.edited_at, p.score_cached, p.comment_count_cached, p.created_at " +
          "FROM posts p WHERE p.community_id = $1 AND p.status = 'published'" + cursorClause +
          " ORDER BY " + order + ", p.id DESC LIMIT $2",
        params,
      );
      const posts = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        type: r.type,
        title: r.title,
        body: r.body,
        url: r.url,
        nsfw: r.nsfw,
        spoiler: r.spoiler,
        status: r.status,
        publishedAt: r.published_at,
        score: Number(r.score_cached),
        commentCount: r.comment_count_cached,
      }));
      let nextCursor: string | null = null;
      if (posts.length === limit) {
        const last = res.rows[res.rows.length - 1] as { published_at: Date; id: string };
        nextCursor = Buffer.from(JSON.stringify({ p: new Date(last.published_at).toISOString(), id: last.id }), "utf8").toString("base64url");
      }
      return { posts, nextCursor };
    },

    async updatePost(actorId: string, postId: string, patch: {
      title?: string;
      body?: string;
      url?: string | null;
      nsfw?: boolean;
      spoiler?: boolean;
    }) {
      const post = await getPostRow(postId);
      if (!post) throw notFoundError("Post not found");
      const isAuthor = post.author_id === actorId;
      const isMod = await communities.canModerate(post.community_id, actorId);
      if (!isAuthor && !isMod) throw forbiddenError("Not allowed to edit this post");
      const next = {
        title: patch.title !== undefined ? patch.title.trim() : post.title,
        body: patch.body !== undefined ? patch.body : post.body,
        url: patch.url !== undefined ? patch.url : post.url,
        nsfw: patch.nsfw ?? post.nsfw,
        spoiler: patch.spoiler ?? post.spoiler,
      };
      if (next.title.length < 1 || next.title.length > TITLE_MAX) throw validationError("Title must be 1-" + TITLE_MAX + " characters");
      if (next.body.length > BODY_MAX) throw validationError("Body must be at most " + BODY_MAX + " characters");
      const diff = buildDiff(
        { title: post.title, body: post.body, url: post.url, nsfw: post.nsfw, spoiler: post.spoiler },
        next as unknown as Record<string, unknown>,
      );
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          await client.query(
            "UPDATE posts SET title = $2, body = $3, url = $4, nsfw = $5, spoiler = $6, edited_at = now(), updated_at = now() WHERE id = $1",
            [postId, next.title, next.body, next.url, next.nsfw, next.spoiler],
          );
          if (Object.keys(diff).length > 0) {
            await client.query("INSERT INTO post_edits (post_id, editor_id, diff) VALUES ($1, $2, $3)", [postId, actorId, diff]);
          }
          await enqueueOutbox(client, 'post.updated', { postId, editorId: actorId });
          await writeAudit(client, { actorId, action: isAuthor ? "post.updated" : "post.updated_by_moderator", entity: "post", entityId: postId });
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

    async deletePost(actorId: string, postId: string) {
      const post = await getPostRow(postId);
      if (!post) throw notFoundError("Post not found");
      const isAuthor = post.author_id === actorId;
      const isMod = await communities.canModerate(post.community_id, actorId);
      if (!isAuthor && !isMod) throw forbiddenError("Not allowed to remove this post");
      await pool.query("UPDATE posts SET status = 'removed', updated_at = now() WHERE id = $1", [postId]);
      await enqueueOutbox(pool, 'post.removed', { postId, removedBy: actorId });
      await writeAudit(pool, { actorId, action: isAuthor ? "post.removed" : "post.removed_by_moderator", entity: "post", entityId: postId });
      return { removed: true };
    },

    async setPostStatus(actorId: string, postId: string, action: "lock" | "unlock" | "archive") {
      const post = await getPostRow(postId);
      if (!post) throw notFoundError("Post not found");
      await requireModerator(post.community_id, actorId);
      let status: PostStatus;
      if (action === "lock") {
        if (post.status !== "published") throw conflictError("Only published posts can be locked");
        status = "locked";
      } else if (action === "unlock") {
        if (post.status !== "locked") throw conflictError("Post is not locked");
        status = "published";
      } else {
        status = "archived";
      }
      await pool.query("UPDATE posts SET status = $2, updated_at = now() WHERE id = $1", [postId, status]);
      await enqueueOutbox(pool, "post." + action + "ed", { postId, actorId });
      await writeAudit(pool, { actorId, action: "post." + action, entity: "post", entityId: postId });
      return { status };
    },

    async getPoll(postId: string, viewerId: string | null) {
      const post = await requireVisiblePost(postId, viewerId);
      if (post.type !== "poll") throw validationError("Post is not a poll");
      const options = await pool.query<{ id: string; ordinal: number; text: string; votes: string }>(
        "SELECT o.id, o.ordinal, o.text, count(v.user_id)::text AS votes FROM poll_options o LEFT JOIN poll_votes v ON v.option_id = o.id WHERE o.post_id = $1 GROUP BY o.id, o.ordinal, o.text ORDER BY o.ordinal",
        [postId],
      );
      let viewerChoice: string | null = null;
      if (viewerId) {
        const mine = await pool.query<{ option_id: string }>("SELECT option_id FROM poll_votes WHERE post_id = $1 AND user_id = $2", [postId, viewerId]);
        viewerChoice = mine.rows[0]?.option_id ?? null;
      }
      return {
        options: options.rows.map((r) => ({ id: r.id, ordinal: r.ordinal, text: r.text, votes: Number(r.votes) })),
        viewerChoice,
      };
    },

    async votePoll(actorId: string, postId: string, optionId: string) {
      const post = await getPostRow(postId);
      if (!post) throw notFoundError("Post not found");
      const canView = await communities.canView(post.community_id, actorId);
      if (!canView) throw notFoundError("Post not found");
      if (post.status !== "published") throw conflictError("Poll is not open");
      const option = await pool.query("SELECT 1 FROM poll_options WHERE id = $1 AND post_id = $2", [optionId, postId]);
      if (option.rows.length === 0) throw notFoundError("Poll option not found");
      await pool.query(
        "INSERT INTO poll_votes (post_id, option_id, user_id) VALUES ($1, $2, $3) " +
          "ON CONFLICT (post_id, user_id) DO UPDATE SET option_id = EXCLUDED.option_id, updated_at = now()",
        [postId, optionId, actorId],
      );
      await writeAudit(pool, { actorId, action: "poll.voted", entity: "post", entityId: postId });
      return this.getPoll(postId, actorId);
    },
  };
}

export type ContentService = ReturnType<typeof createContentService>;
