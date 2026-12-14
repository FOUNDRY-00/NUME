/** HTTP layer for the search module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import { parseSearchQuery, parseSearchSort, parseSearchType } from "./public-api.js";
import type { SearchService, SearchSort } from "./public-api.js";

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.slice(7);
  return null;
}

export interface SearchRoutesOptions {
  search: SearchService;
  identity: IdentityService;
}

export async function searchRoutes(app: FastifyInstance, opts: SearchRoutesOptions): Promise<void> {
  const { search, identity } = opts;
  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }
  async function optionalAuth(request: FastifyRequest): Promise<string | null> {
    try {
      const session = await requireAuth(request);
      return session.userId;
    } catch {
      return null;
    }
  }

  app.get("/api/v1/search", async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const type = parseSearchType(query.type ?? "posts");
    const sort = parseSearchSort(query.sort) as SearchSort;
    const viewerId = await optionalAuth(request);
    const limit = query.limit !== undefined ? Number(query.limit) : undefined;
    const offset = query.offset !== undefined ? Number(query.offset) : undefined;
    if (type === "all") {
      const [posts, comments, communities, users] = await Promise.all([
        search.searchPosts(parseSearchQuery(query.q), viewerId, { limit: 5, offset, sort }),
        search.searchComments(parseSearchQuery(query.q), viewerId, { limit: 5, offset }),
        search.searchCommunities(parseSearchQuery(query.q), viewerId, { limit: 5, offset }),
        search.searchUsers(parseSearchQuery(query.q), { limit: 5, offset }),
      ]);
      return { type, query: posts.query, posts: posts.posts, comments: comments.comments, communities: communities.communities, users: users.users };
    }
    if (type === "posts") {
      if ((query.mode ?? "") === "hybrid") {
        return search.semanticSearchPosts(query.q ?? "", viewerId, {
          community: query.community ?? null,
          author: query.author ?? null,
          sort,
          limit,
          offset,
        });
      }
      return search.searchPosts(query.q ?? "", viewerId, {
        community: query.community ?? null,
        author: query.author ?? null,
        sort,
        limit,
        offset,
      });
    }
    if (type === "comments") return search.searchComments(query.q ?? "", viewerId, { limit, offset });
    if (type === "communities") return search.searchCommunities(query.q ?? "", viewerId, { limit, offset });
    return search.searchUsers(query.q ?? "", { limit, offset });
  });

  app.get("/api/v1/search/trending-topics", async (request) => {
    const query = request.query as Record<string, string | undefined>;
    return search.trendingTopics(query.limit !== undefined ? Number(query.limit) : undefined);
  });

  app.get("/api/v1/communities/:slug/related", async (request) => {
    const params = request.params as { slug?: string };
    const viewerId = await optionalAuth(request);
    const query = request.query as Record<string, string | undefined>;
    return search.relatedCommunities(String(params.slug ?? ""), viewerId, query.limit !== undefined ? Number(query.limit) : undefined);
  });
}
