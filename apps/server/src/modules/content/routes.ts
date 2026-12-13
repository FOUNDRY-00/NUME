successfully downloaded text file (SHA: 58b1ab97023aa71e3f4824be1a485d1cd6eaea92)/** HTTP layer for the content and discussion modules (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { ContentService, PostType } from "./public-api.js";
import type { DiscussionService } from "../discussion/public-api.js";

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

export interface ContentRoutesOptions {
  content: ContentService;
  discussion: DiscussionService;
  identity: IdentityService;
}

export async function contentRoutes(app: FastifyInstance, opts: ContentRoutesOptions): Promise<void> {
  const { content, discussion, identity } = opts;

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

  app.post("/api/v1/communities/:slug/posts", async (request, reply) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const body = (request.body ?? {}) as {
      type?: PostType;
      title?: string;
      body?: string;
      url?: string;
      pollOptions?: string[];
      mediaIds?: string[];
      nsfw?: boolean;
      spoiler?: boolean;
      status?: "draft" | "scheduled" | "published";
      scheduledFor?: string;
    };
    const result = await content.createPost(session.userId, {
      communitySlug: String(params.slug ?? ""),
      type: (body.type ?? "text") as PostType,
      title: String(body.title ?? ""),
      body: body.body,
      url: body.url ?? null,
      pollOptions: body.pollOptions ?? null,
      mediaIds: body.mediaIds ?? null,
      nsfw: body.nsfw,
      spoiler: body.spoiler,
      status: body.status,
      scheduledFor: body.scheduledFor ?? null,
    });
    void reply.status(201);
    return result;
  });

  app.get("/api/v1/communities/:slug/posts", async (request) => {
    const params = request.params as { slug?: string };
    const query = request.query as { sort?: string; limit?: string; cursor?: string };
    const viewerId = await optionalAuth(request);
    const sort = (["new", "top", "hot"].includes(String(query.sort)) ? query.sort : "new") as "new" | "top" | "hot";
    return content.listCommunityPosts(String(params.slug ?? ""), viewerId, {
      sort,
      limit: query.limit ? Number(query.limit) : undefined,
      cursor: query.cursor ?? null,
    });
  });

  app.get("/api/v1/posts/:id", async (request) => {
    const params = request.params as { id?: string };
    const viewerId = await optionalAuth(request);
    return content.getPost(String(params.id ?? ""), viewerId);
  });

  app.patch("/api/v1/posts/:id", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { title?: string; body?: string; url?: string; nsfw?: boolean; spoiler?: boolean };
    return content.updatePost(session.userId, String(params.id ?? ""), {
      title: body.title,
      body: body.body,
      url: body.url,
      nsfw: body.nsfw,
      spoiler: body.spoiler,
    });
  });

  app.delete("/api/v1/posts/:id", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    return content.deletePost(session.userId, String(params.id ?? ""));
  });

  for (const action of ["lock", "unlock", "archive"] as const) {
    app.post("/api/v1/posts/:id/" + action, async (request) => {
      const session = await requireAuth(request);
      const params = request.params as { id?: string };
      return content.setPostStatus(session.userId, String(params.id ?? ""), action);
    });
  }

  app.get("/api/v1/posts/:id/poll", async (request) => {
    const params = request.params as { id?: string };
    const viewerId = await optionalAuth(request);
    return content.getPoll(String(params.id ?? ""), viewerId);
  });

  app.post("/api/v1/posts/:id/poll/vote", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { optionId?: string };
    return content.votePoll(session.userId, String(params.id ?? ""), String(body.optionId ?? ""));
  });

  app.get("/api/v1/posts/:id/comments", async (request) => {
    const params = request.params as { id?: string };
    const query = request.query as { sort?: string; limit?: string; cursor?: string; parentId?: string };
    const viewerId = await optionalAuth(request);
    const sort = (["new", "top"].includes(String(query.sort)) ? query.sort : "new") as "new" | "top";
    return discussion.listComments(String(params.id ?? ""), viewerId, {
      sort,
      limit: query.limit ? Number(query.limit) : undefined,
      cursor: query.cursor ?? null,
      parentId: query.parentId ?? null,
    });
  });

  app.post("/api/v1/posts/:id/comments", async (request, reply) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { body?: string; parentId?: string };
    const result = await discussion.createComment(session.userId, String(params.id ?? ""), {
      body: String(body.body ?? ""),
      parentId: body.parentId ?? null,
    });
    void reply.status(201);
    return result;
  });

  app.patch("/api/v1/comments/:id", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { body?: string };
    return discussion.updateComment(session.userId, String(params.id ?? ""), String(body.body ?? ""));
  });

  app.delete("/api/v1/comments/:id", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    return discussion.deleteComment(session.userId, String(params.id ?? ""));
  });

  app.post("/api/v1/posts/:id/subscribe", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    return discussion.subscribe(session.userId, String(params.id ?? ""));
  });

  app.delete("/api/v1/posts/:id/subscribe", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    return discussion.unsubscribe(session.userId, String(params.id ?? ""));
  });
}
