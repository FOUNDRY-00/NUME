/**
 * Feed engine (Phase 7). NUME-owned ranking, configurable at runtime via
 * feed_configs (ADR-003: server-authoritative; no client-submitted scores).
 * Rank = (wVote*score + wComment*comments + 1) / (age_hours + 2)^gravity.
 */
import {
  forbiddenError,
  notFoundError,
  unauthenticatedError,
  validationError,
  type DbPool,
} from '@nume/core';

export type FeedName = "latest" | "popular" | "trending" | "home" | "following" | "recommended";
export type FeedSort = "new" | "top" | "hot";
const LIMIT_MAX = 50;

export interface RankParams {
  wVote: number;
  wComment: number;
  gravity: number;
}

export function parseRankParams(raw: unknown): RankParams {
  const p = (raw ?? {}) as Partial<RankParams>;
  const wVote = Number(p.wVote ?? 1);
  const wComment = Number(p.wComment ?? 2);
  const gravity = Number(p.gravity ?? 1.5);
  if (!Number.isFinite(wVote) || wVote < 0) throw validationError("Invalid wVote");
  if (!Number.isFinite(wComment) || wComment < 0) throw validationError("Invalid wComment");
  if (!Number.isFinite(gravity) || gravity <= 0 || gravity > 10) throw validationError("Invalid gravity");
  return { wVote, wComment, gravity };
}

export function rankExpression(params: RankParams, alias = "p"): string {
  const weighted = "(" + alias + ".score_cached * " + params.wVote + " + " + alias + ".comment_count_cached * " + params.wComment + " + 1)";
  const decay = "power(GREATEST(EXTRACT(EPOCH FROM (now() - " + alias + ".published_at)) / 3600.0, 0) + 2, " + params.gravity + ")";
  return "(" + weighted + " / " + decay + ")";
}

export function createFeedsService(pool: DbPool) {
  async function getRankParams(): Promise<RankParams> {
    const res = await pool.query<{ params: unknown }>("SELECT params FROM feed_configs WHERE is_default = true LIMIT 1");
    return parseRankParams(res.rows[0]?.params);
  }

  // Private communities are visible to members only (threat model T11).
  // viewerId is bound as $1 whenever present.
  function visibilityClause(hasViewer: boolean): string {
    if (hasViewer) {
      return " AND (c.visibility <> 'private' OR EXISTS (SELECT 1 FROM community_members vm WHERE vm.community_id = c.id AND vm.user_id = $1)) ";
    }
    return " AND c.visibility <> 'private' ";
  }

  // Phase 19 kill switch (platform_config.recommendations_enabled).
  async function isRecommendationsEnabled(): Promise<boolean> {
    const res = await pool.query<{ value: unknown }>(
      "SELECT value FROM platform_config WHERE key = 'recommendations_enabled'",
    );
    return res.rows[0]?.value !== false;
  }

  return {
    async getRankParams,

    async updateRankParams(name: string, params: RankParams): Promise<void> {
      await pool.query("UPDATE feed_configs SET params = $2, updated_at = now() WHERE name = $1", [name, params]);
    },

    async getPrefs(userId: string) {
      const res = await pool.query<{ default_sort: FeedSort; hide_nsfw: boolean }>(
        "SELECT default_sort, hide_nsfw FROM feed_prefs WHERE user_id = $1",
        [userId],
      );
      const row = res.rows[0];
      return { defaultSort: row?.default_sort ?? ('hot' as FeedSort), hideNsfw: row?.hide_nsfw ?? true };
    },

    async setPrefs(userId: string, patch: { defaultSort?: FeedSort; hideNsfw?: boolean }) {
      await pool.query(
        "INSERT INTO feed_prefs (user_id, default_sort, hide_nsfw) VALUES ($1, COALESCE($2, 'hot'), COALESCE($3, true)) " +
          "ON CONFLICT (user_id) DO UPDATE SET default_sort = COALESCE($2, feed_prefs.default_sort), hide_nsfw = COALESCE($3, feed_prefs.hide_nsfw), updated_at = now()",
        [userId, patch.defaultSort ?? null, patch.hideNsfw ?? null],
      );
      return this.getPrefs(userId);
    },

    async getFeed(
      feed: FeedName,
      viewerId: string | null,
      options?: { limit?: number; cursor?: string | null; sort?: FeedSort },
    ) {
      if ((feed === "home" || feed === "following" || feed === "recommended") && !viewerId) {
        throw unauthenticatedError("Sign in to see your personalized feed");
      }
      const limit = Math.min(Math.max(options?.limit ?? 20, 1), LIMIT_MAX);
      const hideNsfw = viewerId ? (await this.getPrefs(viewerId)).hideNsfw : true;
      const params: unknown[] = [];
      if (viewerId) params.push(viewerId);
      const cursorClause = options?.cursor
        ? " AND (p.published_at, p.id) < ($" + (viewerId ? 2 : 1) + "::timestamptz, $" + (viewerId ? 3 : 2) + "::uuid)"
        : "";
      if (options?.cursor) {
        try {
          const decoded = JSON.parse(Buffer.from(options.cursor, "base64url").toString("utf8")) as { p: string; id: string };
          params.push(new Date(decoded.p));
          params.push(decoded.id);
        } catch {
          throw validationError("Invalid cursor");
        }
      }

      let join = " FROM posts p JOIN communities c ON c.id = p.community_id JOIN users u ON u.id = p.author_id ";
      let where =
        " WHERE p.status = 'published' AND c.status = 'active' AND u.status = 'active' " +
        visibilityClause(Boolean(viewerId)) +
        (hideNsfw ? " AND p.nsfw = false " : " ") +
        cursorClause;
      let order = "";
      let selectExtra = "";

      if (feed === "latest") {
        order = " ORDER BY p.published_at DESC, p.id DESC ";
      } else if (feed === "popular") {
        order = " ORDER BY p.score_cached DESC, p.published_at DESC, p.id DESC ";
      } else if (feed === "trending") {
        const rank = rankExpression(await getRankParams());
        selectExtra = ", " + rank + " AS rank_score";
        order = " ORDER BY rank_score DESC, p.published_at DESC, p.id DESC ";
      } else if (feed === "home") {
        join +=
          " JOIN community_members hm ON hm.community_id = c.id AND hm.user_id = $1 " +
          " LEFT JOIN feed_signals fs ON fs.community_id = c.id AND fs.user_id = $1 ";
        const rank = rankExpression(await getRankParams());
        selectExtra = ", (" + rank + " * (1 + LEAST(COALESCE(fs.engagement_score, 0), 5) / 10.0)) AS rank_score";
        order = " ORDER BY rank_score DESC, p.published_at DESC, p.id DESC ";
      } else if (feed === "following") {
        join += " JOIN follows f ON f.followee_id = p.author_id AND f.follower_id = $1 ";
        order = " ORDER BY p.published_at DESC, p.id DESC ";
      } else {
        if (!(await isRecommendationsEnabled())) throw forbiddenError("Recommendations are disabled");
        const gravity = (await getRankParams()).gravity;
        join += " LEFT JOIN feed_signals ms ON ms.community_id = c.id AND ms.user_id = $1 ";
        where +=
          " AND p.author_id <> $1 " +
          " AND NOT EXISTS (SELECT 1 FROM votes v WHERE v.target = 'post' AND v.target_id = p.id AND v.user_id = $1) ";
        const peerBonus =
          "COALESCE((SELECT SUM(pm.shared) FROM (" +
          "SELECT m2.user_id, COUNT(*)::int AS shared FROM community_members m1 " +
          "JOIN community_members m2 ON m2.community_id = m1.community_id AND m2.user_id <> m1.user_id " +
          "WHERE m1.user_id = $1 GROUP BY m2.user_id" +
          ") peers JOIN community_members pm ON pm.user_id = peers.user_id WHERE pm.community_id = c.id), 0)";
        selectExtra =
          ", ((COALESCE(ms.engagement_score, 0) * 2.0 + " + peerBonus + " * 0.1 + GREATEST(p.score_cached, 0) * 0.2) / " +
          "power(GREATEST(EXTRACT(EPOCH FROM (now() - p.published_at)) / 3600.0, 0) + 2, " + gravity + ")) AS rank_score";
        order = " ORDER BY rank_score DESC, p.published_at DESC, p.id DESC ";
      }

      const res = await pool.query(
        "SELECT p.id, p.community_id, p.author_id, p.type, p.title, p.body, p.url, p.nsfw, p.spoiler, p.published_at, p.score_cached, p.comment_count_cached, c.slug AS community_slug, u.username AS author_username" +
          selectExtra + join + where + order + " LIMIT " + String(limit),
        params,
      );
      const posts = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        communityId: r.community_id,
        communitySlug: r.community_slug,
        authorUsername: r.author_username,
        type: r.type,
        title: r.title,
        body: r.body,
        url: r.url,
        nsfw: r.nsfw,
        spoiler: r.spoiler,
        publishedAt: r.published_at,
        score: Number(r.score_cached),
        commentCount: r.comment_count_cached,
        rankScore: r.rank_score !== undefined ? Number(r.rank_score) : undefined,
      }));
      let nextCursor: string | null = null;
      if (posts.length === limit) {
        const last = res.rows[res.rows.length - 1] as { published_at: Date; id: string };
        if (last?.published_at) {
          nextCursor = Buffer.from(
            JSON.stringify({ p: new Date(last.published_at).toISOString(), id: last.id }),
            "utf8",
          ).toString("base64url");
        }
      }
      return { feed, posts, nextCursor };
    },
  };
}

export type FeedsService = ReturnType<typeof createFeedsService>;
