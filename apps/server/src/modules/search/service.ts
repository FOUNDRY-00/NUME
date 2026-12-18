/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
/**
 * Search & discovery (Phase 8). Postgres full-text search over posts,
 * comments, communities and users, plus trending topics and related
 * communities. All ranking is computed server-side (ADR-003).
 */
import { notFoundError, validationError, embedText, toPgVector, type DbPool } from "@nume/core";

export type SearchType = "posts" | "comments" | "communities" | "users" | "all";
export type SearchSort = "relevance" | "new" | "top";

const QUERY_MAX = 200;
const LIMIT_MAX = 50;
const OFFSET_MAX = 10_000;
const COMMON_WORDS = new Set(["http", "https", "www", "com", "org", "net", "just", "like", "the", "and", "for", "with", "that", "this"]);

export const SEARCH_TYPES: SearchType[] = ["posts", "comments", "communities", "users", "all"];
export const SEARCH_SORTS: SearchSort[] = ["relevance", "new", "top"];

export function parseSearchQuery(raw: unknown): string {
  const q = typeof raw === "string" ? raw.trim() : "";
  if (q.length < 1 || q.length > QUERY_MAX) {
    throw validationError("Query must be 1-" + QUERY_MAX + " characters");
  }
  return q;
}

export function parseSearchType(raw: unknown): SearchType {
  if (typeof raw !== "string" || !SEARCH_TYPES.includes(raw as SearchType)) {
    throw validationError("type must be one of: posts, comments, communities, users, all");
  }
  return raw as SearchType;
}

export function parseSearchSort(raw: unknown): SearchSort {
  const sort = raw === undefined || raw === null ? "relevance" : raw;
  if (typeof sort !== "string" || !SEARCH_SORTS.includes(sort as SearchSort)) {
    throw validationError("sort must be one of: relevance, new, top");
  }
  return sort as SearchSort;
}

export function clampLimit(raw: unknown, fallback = 20): number {
  const n = Number(raw ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), 1), LIMIT_MAX);
}

export function clampOffset(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.trunc(n), OFFSET_MAX);
}

const RRF_K = 60;

export interface SearchPostsOptions {
  community?: string | null;
  author?: string | null;
  sort?: SearchSort;
  limit?: number;
  offset?: number;
}

export interface SearchListOptions {
  limit?: number;
  offset?: number;
}

export function createSearchService(pool: DbPool) {
  // Private communities are visible to members only (threat model T11).
  function visibilityClause(hasViewer: boolean): string {
    if (hasViewer) {
      return " AND (c.visibility <> 'private' OR EXISTS (SELECT 1 FROM community_members vm WHERE vm.community_id = c.id AND vm.user_id = $1)) ";
    }
    return " AND c.visibility <> 'private' ";
  }

  async function viewerHideNsfw(viewerId: string | null): Promise<boolean> {
    if (!viewerId) return true;
    const res = await pool.query<{ hide_nsfw: boolean }>("SELECT hide_nsfw FROM feed_prefs WHERE user_id = $1", [viewerId]);
    return res.rows[0]?.hide_nsfw ?? true;
  }

  return {
    async searchPosts(q: string, viewerId: string | null, opts: SearchPostsOptions = {}) {
      const query = parseSearchQuery(q);
      const hideNsfw = await viewerHideNsfw(viewerId);
      const params: unknown[] = [];
      if (viewerId) params.push(viewerId);
      params.push(query);
      const tsq = "websearch_to_tsquery('english', $" + params.length + ")";
      let where =
        " WHERE p.status = 'published' AND c.status = 'active' AND u.status = 'active' AND p.search_vector @@ " + tsq +
        visibilityClause(Boolean(viewerId)) +
        (hideNsfw ? " AND p.nsfw = false " : " ");
      if (opts.community) {
        params.push(opts.community);
        where += " AND c.slug = $" + params.length + "::citext ";
      }
      if (opts.author) {
        params.push(opts.author);
        where += " AND u.username = $" + params.length + "::citext ";
      }
      let order: string;
      if (opts.sort === "new") {
        order = " ORDER BY p.published_at DESC, p.id DESC ";
      } else if (opts.sort === "top") {
        order = " ORDER BY p.score_cached DESC, p.published_at DESC, p.id DESC ";
      } else {
        order = " ORDER BY ts_rank(p.search_vector, " + tsq + ") DESC, p.published_at DESC, p.id DESC ";
      }
      const select =
        "SELECT p.id, p.community_id, p.type, p.title, p.url, p.nsfw, p.spoiler, p.published_at, p.score_cached, p.comment_count_cached, c.slug AS community_slug, u.username::text AS author_username, " +
        "ts_rank(p.search_vector, " + tsq + ") AS rank, " +
        "ts_headline('english', p.body, " + tsq + ", 'StartSel=<mark>, StopSel=</mark>, MaxWords=35, MinWords=15') AS headline ";
      const from = " FROM posts p JOIN communities c ON c.id = p.community_id JOIN users u ON u.id = p.author_id ";
      const res = await pool.query(
        select + from + where + order + " LIMIT " + clampLimit(opts.limit) + " OFFSET " + clampOffset(opts.offset),
        params,
      );
      const posts = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        communityId: r.community_id,
        communitySlug: r.community_slug,
        authorUsername: r.author_username,
        type: r.type,
        title: r.title,
        url: r.url,
        nsfw: r.nsfw,
        spoiler: r.spoiler,
        publishedAt: r.published_at,
        score: Number(r.score_cached),
        commentCount: Number(r.comment_count_cached),
        rank: Number(r.rank),
        headline: r.headline,
      }));
      return { query, posts };
    },

    async searchComments(q: string, viewerId: string | null, opts: SearchListOptions = {}) {
      const query = parseSearchQuery(q);
      const params: unknown[] = [];
      if (viewerId) params.push(viewerId);
      params.push(query);
      const tsq = "websearch_to_tsquery('english', $" + params.length + ")";
      const where =
        " WHERE cm.status = 'active' AND p.status = 'published' AND c.status = 'active' AND u.status = 'active' AND cm.search_vector @@ " + tsq +
        visibilityClause(Boolean(viewerId));
      const select =
        "SELECT cm.id, cm.post_id, cm.parent_id, cm.body, cm.created_at, cm.score_cached, p.title AS post_title, c.slug AS community_slug, u.username::text AS author_username, " +
        "ts_rank(cm.search_vector, " + tsq + ") AS rank, " +
        "ts_headline('english', cm.body, " + tsq + ", 'StartSel=<mark>, StopSel=</mark>, MaxWords=35, MinWords=15') AS headline ";
      const from = " FROM comments cm JOIN posts p ON p.id = cm.post_id JOIN communities c ON c.id = p.community_id JOIN users u ON u.id = cm.author_id ";
      const res = await pool.query(
        select + from + where + " ORDER BY ts_rank(cm.search_vector, " + tsq + ") DESC, cm.created_at DESC LIMIT " + clampLimit(opts.limit) + " OFFSET " + clampOffset(opts.offset),
        params,
      );
      const comments = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        postId: r.post_id,
        parentId: r.parent_id,
        postTitle: r.post_title,
        communitySlug: r.community_slug,
        authorUsername: r.author_username,
        body: r.body,
        createdAt: r.created_at,
        score: Number(r.score_cached),
        rank: Number(r.rank),
        headline: r.headline,
      }));
      return { query, comments };
    },

    async searchCommunities(q: string, viewerId: string | null, opts: SearchListOptions = {}) {
      const query = parseSearchQuery(q);
      const params: unknown[] = [];
      if (viewerId) params.push(viewerId);
      params.push(query);
      const tsq = "websearch_to_tsquery('english', $" + params.length + ")";
      const where = " WHERE c.status = 'active' AND c.search_vector @@ " + tsq + visibilityClause(Boolean(viewerId));
      const res = await pool.query(
        "SELECT c.id, c.slug, c.name, c.description, c.visibility, c.member_count, ts_rank(c.search_vector, " + tsq + ") AS rank " +
          "FROM communities c " + where +
          " ORDER BY ts_rank(c.search_vector, " + tsq + ") DESC, c.member_count DESC LIMIT " + clampLimit(opts.limit) + " OFFSET " + clampOffset(opts.offset),
        params,
      );
      const communities = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        slug: String(r.slug),
        name: r.name,
        description: r.description,
        visibility: r.visibility,
        memberCount: Number(r.member_count),
        rank: Number(r.rank),
      }));
      return { query, communities };
    },

    async searchUsers(q: string, opts: SearchListOptions = {}) {
      const query = parseSearchQuery(q);
      const tsq = "websearch_to_tsquery('english', $1)";
      const res = await pool.query(
        "SELECT u.id, u.username::text AS username, pr.display_name, pr.contribution_score, ts_rank(u.search_vector, " + tsq + ") AS rank " +
          "FROM users u LEFT JOIN profiles pr ON pr.user_id = u.id " +
          "WHERE u.status = 'active' AND (u.search_vector @@ " + tsq + " OR u.username::text ILIKE $2) " +
          " ORDER BY ts_rank(u.search_vector, " + tsq + ") DESC, u.username ASC LIMIT " + clampLimit(opts.limit) + " OFFSET " + clampOffset(opts.offset),
        [query, query + "%"],
      );
      const users = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        username: r.username,
        displayName: r.display_name,
        contributionScore: r.contribution_score === null ? undefined : Number(r.contribution_score),
        rank: Number(r.rank),
      }));
      return { query, users };
    },

    async vectorCandidates(q: string, viewerId: string | null, opts: SearchPostsOptions = {}) {
      const query = parseSearchQuery(q);
      const hideNsfw = await viewerHideNsfw(viewerId);
      const vector = toPgVector(embedText(query));
      const params: unknown[] = [];
      if (viewerId) params.push(viewerId);
      const vecIdx = params.length + 1;
      params.push(vector);
      let where =
        " WHERE p.status = 'published' AND c.status = 'active' AND u.status = 'active' " +
        visibilityClause(Boolean(viewerId)) +
        (hideNsfw ? " AND p.nsfw = false " : " ");
      if (opts.community) {
        params.push(opts.community);
        where += " AND c.slug = $" + params.length + "::citext ";
      }
      if (opts.author) {
        params.push(opts.author);
        where += " AND u.username = $" + params.length + "::citext ";
      }
      const select =
        "SELECT p.id, p.community_id, p.type, p.title, p.url, p.nsfw, p.spoiler, p.published_at, p.score_cached, p.comment_count_cached, c.slug AS community_slug, u.username::text AS author_username, " +
        "1 - (e.embedding <=> $" + vecIdx + "::vector) AS similarity ";
      const from =
        " FROM post_embeddings e JOIN posts p ON p.id = e.post_id JOIN communities c ON c.id = p.community_id JOIN users u ON u.id = p.author_id ";
      const res = await pool.query(
        select + from + where + " ORDER BY e.embedding <=> $" + vecIdx + "::vector LIMIT " + clampLimit(opts.limit),
        params,
      );
      const posts = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        communityId: r.community_id,
        communitySlug: r.community_slug,
        authorUsername: r.author_username,
        type: r.type,
        title: r.title,
        url: r.url,
        nsfw: r.nsfw,
        spoiler: r.spoiler,
        publishedAt: r.published_at,
        score: Number(r.score_cached),
        commentCount: Number(r.comment_count_cached),
        similarity: Number(r.similarity),
      }));
      return { posts };
    },

    async semanticSearchPosts(q: string, viewerId: string | null, opts: SearchPostsOptions = {}) {
      const query = parseSearchQuery(q);
      const limit = clampLimit(opts.limit);
      const [fts, sem] = await Promise.all([
        this.searchPosts(query, viewerId, { ...opts, limit }),
        this.vectorCandidates(query, viewerId, { community: opts.community, author: opts.author, limit }),
      ]);
      const ftsPosts = fts.posts as any[];
      const semPosts = sem.posts as any[];
      // Reciprocal rank fusion (k = 60): score(d) = sum over lists of 1/(k + rank).
      const fused = new Map<string, Record<string, unknown>>();
      for (let i = 0; i < ftsPosts.length; i++) {
        const post = ftsPosts[i]!;
        fused.set(post.id, { ...post, similarity: null, fusedRank: 1 / (RRF_K + i + 1) });
      }
      for (let j = 0; j < semPosts.length; j++) {
        const cand = semPosts[j]!;
        const contribution = 1 / (RRF_K + j + 1);
        const existing = fused.get(cand.id);
        if (existing) {
          existing.fusedRank = (existing.fusedRank as number) + contribution;
          existing.similarity = cand.similarity;
        } else {
          fused.set(cand.id, { ...cand, rank: 0, headline: null, semanticOnly: true, fusedRank: contribution });
        }
      }
      const posts = Array.from(fused.values())
        .sort((a, b) => (b.fusedRank as number) - (a.fusedRank as number))
        .slice(0, limit);
      return { query, mode: "hybrid" as const, posts };
    },

    async trendingTopics(limit?: number) {
      // Top lexemes from posts published in the last 7 days (ts_stat).
      // Honest deferral: a materialized/cached variant arrives with scale work.
      const statQuery =
        "SELECT search_vector FROM posts WHERE status = 'published' AND published_at IS NOT NULL AND published_at > now() - interval '7 days'";
      const max = clampLimit(limit, 10);
      const res = await pool.query<{ word: string; nentry: string | number }>(
        "SELECT word, nentry FROM ts_stat('" + statQuery + "') ORDER BY nentry DESC, word ASC LIMIT $1",
        [max],
      );
      const topics = res.rows
        .map((r) => ({ word: r.word, count: Number(r.nentry) }))
        .filter((t) => t.word.length >= 3 && !COMMON_WORDS.has(t.word));
      return { topics: topics.slice(0, max) };
    },

    async relatedCommunities(slug: string, viewerId: string | null, limit?: number) {
      const target = await pool.query<{ id: string }>(
        "SELECT id FROM communities WHERE slug = $1 AND status = 'active'",
        [slug],
      );
      const row = target.rows[0];
      if (!row) throw notFoundError("Community not found");
      const params: unknown[] = [row.id];
      let visibility = " AND c.visibility <> 'private' ";
      if (viewerId) {
        params.push(viewerId);
        visibility =
          " AND (c.visibility <> 'private' OR EXISTS (SELECT 1 FROM community_members vm WHERE vm.community_id = c.id AND vm.user_id = $" + params.length + ")) ";
      }
      params.push(clampLimit(limit, 5));
      const res = await pool.query(
        "SELECT c.id, c.slug, c.name, c.description, c.visibility, c.member_count, COUNT(*)::int AS shared_members " +
          "FROM community_members m1 " +
          "JOIN community_members m2 ON m2.user_id = m1.user_id AND m2.community_id <> m1.community_id " +
          "JOIN communities c ON c.id = m2.community_id " +
          "WHERE m1.community_id = $1 AND c.status = 'active'" + visibility +
          " GROUP BY c.id ORDER BY shared_members DESC, c.member_count DESC LIMIT $" + params.length,
        params,
      );
      const related = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        slug: String(r.slug),
        name: r.name,
        description: r.description,
        visibility: r.visibility,
        memberCount: Number(r.member_count),
        sharedMembers: Number(r.shared_members),
      }));
      return { community: slug, related };
    },
  };
}

export type SearchService = ReturnType<typeof createSearchService>;
