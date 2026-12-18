/** HTTP layer for the moderation module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { notFoundError, unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { ModerationService, ReportStatus } from "./public-api.js";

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

export interface ModerationRoutesOptions {
  moderation: ModerationService;
  identity: IdentityService;
  communities: import("../communities/public-api.js").CommunitiesService;
}

export async function moderationRoutes(app: FastifyInstance, opts: ModerationRoutesOptions): Promise<void> {
  const { moderation, identity, communities } = opts;
  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return { session };
  }

  app.post("/api/v1/reports", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as { targetType?: string; targetId?: string; community?: string; reason?: string; details?: string };
    let communityId: string | null = null;
    if (body.targetType === "user") {
      if (!body.community) throw notFoundError("Community not found");
      communityId = await communities.getCommunityIdBySlug(body.community);
      if (!communityId) throw notFoundError("Community not found");
    }
    return moderation.createReport(session.userId, {
      targetType: body.targetType,
      targetId: body.targetId ?? null,
      communityId,
      reason: body.reason,
      details: body.details ?? "",
    });
  });

  app.get("/api/v1/communities/:slug/moderation/reports", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { slug?: string };
    const query = request.query as Record<string, string | undefined>;
    const status = query.status && ["open", "resolved", "dismissed"].includes(query.status) ? (query.status as ReportStatus) : null;
    return moderation.listReports(String(params.slug ?? ""), session.userId, {
      status,
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.post("/api/v1/moderation/reports/:reportId/resolve", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { reportId?: string };
    const body = (request.body ?? {}) as { resolution?: string; note?: string };
    return moderation.resolveReport(session.userId, String(params.reportId ?? ""), { resolution: body.resolution, note: body.note ?? "" });
  });

  app.get("/api/v1/communities/:slug/moderation/actions", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { slug?: string };
    const query = request.query as Record<string, string | undefined>;
    return moderation.listActions(String(params.slug ?? ""), session.userId, {
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.post("/api/v1/moderation/actions/:actionId/appeals", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { actionId?: string };
    const body = (request.body ?? {}) as { statement?: string };
    return moderation.createAppeal(session.userId, { actionId: params.actionId ?? null, statement: body.statement });
  });

  app.get("/api/v1/communities/:slug/moderation/appeals", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { slug?: string };
    const query = request.query as Record<string, string | undefined>;
    const status = query.status && ["pending", "upheld", "overturned"].includes(query.status)
      ? (query.status as "pending" | "upheld" | "overturned")
      : "pending";
    return moderation.listAppeals(String(params.slug ?? ""), session.userId, {
      status,
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.post("/api/v1/moderation/appeals/:appealId/decisions", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { appealId?: string };
    const body = (request.body ?? {}) as { decision?: string; note?: string };
    return moderation.decideAppeal(session.userId, String(params.appealId ?? ""), { decision: body.decision, note: body.note ?? "" });
  });
}
