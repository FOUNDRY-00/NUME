/** HTTP layer for the communities module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { forbiddenError, unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { CommunitiesService, CommunityRole, Visibility } from "./public-api.js";

export interface CommunitiesRoutesOptions {
  communities: CommunitiesService;
  identity: IdentityService;
  secureCookies: boolean;
}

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

export async function communitiesRoutes(app: FastifyInstance, opts: CommunitiesRoutesOptions): Promise<void> {
  const { communities, identity } = opts;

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

  app.post("/api/v1/communities", async (request, reply) => {
    const session = await requireAuth(request);
    const body = (request.body ?? {}) as { slug?: string; name?: string; description?: string; visibility?: Visibility };
    const created = await communities.createCommunity({
      slug: String(body.slug ?? ""),
      name: String(body.name ?? ""),
      description: body.description ? String(body.description) : undefined,
      visibility: body.visibility,
      ownerId: session.userId,
    });
    void reply.status(201);
    return created;
  });

  app.get("/api/v1/communities", async (request) => {
    const query = request.query as { q?: string; limit?: string; cursor?: string };
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 20;
    const cursor = query.cursor ? Number.parseInt(query.cursor, 10) : null;
    return communities.listCommunities(query.q ?? null, Number.isFinite(limit) ? limit : 20, Number.isFinite(cursor as number) ? cursor : null);
  });

  app.get("/api/v1/communities/:slug", async (request) => {
    const params = request.params as { slug?: string };
    const viewerId = await optionalAuth(request);
    return communities.getCommunityDetail(String(params.slug ?? ""), viewerId);
  });

  app.patch("/api/v1/communities/:slug", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const body = (request.body ?? {}) as { name?: string; description?: string; settings?: Record<string, unknown> };
    return communities.updateCommunity(String(params.slug ?? ""), session.userId, body);
  });

  app.delete("/api/v1/communities/:slug", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    return communities.deleteCommunity(String(params.slug ?? ""), session.userId);
  });

  app.post("/api/v1/communities/:slug/join", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const body = (request.body ?? {}) as { invitationToken?: string };
    return communities.joinCommunity(String(params.slug ?? ""), session.userId, body.invitationToken ?? null);
  });

  app.post("/api/v1/communities/:slug/leave", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    return communities.leaveCommunity(String(params.slug ?? ""), session.userId);
  });

  app.get("/api/v1/communities/:slug/members", async (request) => {
    const params = request.params as { slug?: string };
    const query = request.query as { limit?: string };
    const viewerId = await optionalAuth(request);
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 50;
    return communities.listMembers(String(params.slug ?? ""), viewerId, Number.isFinite(limit) ? limit : 50);
  });

  app.patch("/api/v1/communities/:slug/members/:userId", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string; userId?: string };
    const body = (request.body ?? {}) as { role?: CommunityRole };
    return communities.updateMemberRole(String(params.slug ?? ""), session.userId, String(params.userId ?? ""), (body.role ?? "member") as CommunityRole);
  });

  app.delete("/api/v1/communities/:slug/members/:userId", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string; userId?: string };
    return communities.removeMember(String(params.slug ?? ""), session.userId, String(params.userId ?? ""));
  });

  app.post("/api/v1/communities/:slug/bans", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const body = (request.body ?? {}) as { userId?: string; reason?: string; expiresAt?: string };
    if (!body.userId) throw forbiddenError("userId is required");
    const expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
    return communities.banMember(String(params.slug ?? ""), session.userId, String(body.userId), body.reason ?? "", expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null);
  });

  app.delete("/api/v1/communities/:slug/bans/:userId", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string; userId?: string };
    return communities.unbanMember(String(params.slug ?? ""), session.userId, String(params.userId ?? ""));
  });

  app.post("/api/v1/communities/:slug/rules", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const body = (request.body ?? {}) as { ordinal?: number; title?: string; description?: string };
    return communities.addRule(String(params.slug ?? ""), session.userId, Number(body.ordinal ?? 0), String(body.title ?? ""), String(body.description ?? ""));
  });

  app.post("/api/v1/communities/:slug/invitations", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const body = (request.body ?? {}) as { role?: "member" | "mod" | "admin" };
    const role = body.role ?? "member";
    if (!["member", "mod", "admin"].includes(role)) throw forbiddenError("Invalid invitation role");
    return communities.createInvitation(String(params.slug ?? ""), session.userId, role);
  });

  app.get("/api/v1/communities/:slug/audit", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { slug?: string };
    const query = request.query as { limit?: string };
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 100;
    return communities.getAuditLog(String(params.slug ?? ""), session.userId, Number.isFinite(limit) ? limit : 100);
  });
}
