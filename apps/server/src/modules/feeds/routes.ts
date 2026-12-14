/** HTTP layer for the feeds module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { FeedsService, FeedName, FeedSort } from "./public-api.js";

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

export interface FeedsRoutesOptions {
  feeds: FeedsService;
  identity: IdentityService;
}

const FEEDS: FeedName[] = ["latest", "popular", "trending", "home", "following", "recommended"];
const SORTS: FeedSort[] = ["new", "top", "hot"];

export async function feedsRoutes(app: FastifyInstance, opts: FeedsRoutesOptions): Promise<void> {
  const { feeds, identity } = opts;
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

  app.get("/api/v1/feeds/:feed", async (request) => {
    const params = request.params as { feed?: string };
    const feed = String(params.feed ?? "") as FeedName;
    if (!FEEDS.includes(feed)) throw notFoundFeed();
    const query = request.query as { limit?: string; cursor?: string; sort?: string };
    const viewerId = await optionalAuth(request);
    const sort = SORTS.includes(query.sort as FeedSort) ? (query.sort as FeedSort) : undefined;
    return feeds.getFeed(feed, viewerId, {
      limit: query.limit ? Number(query.limit) : undefined,
      cursor: query.cursor ?? null,
      sort,
    });
  });

  app.get("/api/v1/me/feed-prefs", async (request) => {
    const { session } = await requireAuth(request);
    return feeds.getPrefs(session.userId);
  });

  app.put("/api/v1/me/feed-prefs", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as { defaultSort?: string; hideNsfw?: boolean };
    const defaultSort = SORTS.includes(body.defaultSort as FeedSort) ? (body.defaultSort as FeedSort) : undefined;
    if (body.defaultSort !== undefined && !SORTS.includes(body.defaultSort as FeedSort)) {
      throw validationError("defaultSort must be one of: new, top, hot");
    }
    return feeds.setPrefs(session.userId, { defaultSort, hideNsfw: body.hideNsfw });
  });

  function notFoundFeed(): Error {
    const err = new Error("Unknown feed");
    (err as { statusCode?: number }).statusCode = 404;
    return err;
  }
}
