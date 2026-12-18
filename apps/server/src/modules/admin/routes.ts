/** HTTP layer for the admin module (API v1, Phase 13). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { forbiddenError, unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import { parseSettingsPatch } from "./public-api.js";
import type { AdminService } from "./public-api.js";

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

export interface AdminRoutesOptions {
  admin: AdminService;
  identity: IdentityService;
}

export async function adminRoutes(app: FastifyInstance, opts: AdminRoutesOptions): Promise<void> {
  const { admin, identity } = opts;

  async function requireActor(request: FastifyRequest, minimum: "staff" | "admin") {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    const { roles } = await admin.roles(session.userId);
    if (roles.indexOf("admin") !== -1) return session;
    if (minimum === "staff" && roles.indexOf("staff") !== -1) return session;
    throw forbiddenError("Platform staff access required");
  }

  app.get("/api/v1/admin/stats", async (request) => {
    await requireActor(request, "staff");
    return admin.platformStats();
  });

  app.get("/api/v1/admin/users", async (request) => {
    await requireActor(request, "staff");
    const query = request.query as Record<string, string | undefined>;
    return admin.listUsers({
      q: query.q,
      status: query.status,
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.post("/api/v1/admin/users/:id/status", async (request) => {
    const actor = await requireActor(request, "admin");
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { status?: string; reason?: string };
    return admin.setUserStatus(actor.userId, String(params.id ?? ""), String(body.status ?? ""), body.reason ? String(body.reason) : "");
  });

  app.post("/api/v1/admin/users/:id/roles", async (request) => {
    const actor = await requireActor(request, "admin");
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { role?: string; op?: string };
    const op = String(body.op ?? "grant");
    if (op === "grant") return admin.grantRole(actor.userId, String(params.id ?? ""), String(body.role ?? ""));
    if (op === "revoke") return admin.revokeRole(actor.userId, String(params.id ?? ""), String(body.role ?? ""));
    throw validationError("op must be grant or revoke");
  });

  app.post("/api/v1/admin/api-keys/:id/tier", async (request) => {
    const actor = await requireActor(request, "admin");
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { tier?: string };
    return admin.setApiKeyTier(actor.userId, String(params.id ?? ""), String(body.tier ?? ""));
  });

  app.get("/api/v1/admin/settings", async (request) => {
    await requireActor(request, "staff");
    return admin.getSettings();
  });

  app.put("/api/v1/admin/settings", async (request) => {
    const actor = await requireActor(request, "admin");
    return admin.setSettings(actor.userId, parseSettingsPatch(request.body));
  });

  app.get("/api/v1/admin/emails", async (request) => {
    await requireActor(request, "staff");
    const query = request.query as Record<string, string | undefined>;
    return admin.listEmails({
      status: query.status,
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.get("/api/v1/admin/audit", async (request) => {
    await requireActor(request, "staff");
    const query = request.query as Record<string, string | undefined>;
    return admin.listAudit({
      actorId: query.actor,
      entity: query.entity,
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.get("/api/v1/admin/email-suppressions", async (request) => {
    await requireActor(request, "staff");
    const query = request.query as Record<string, string | undefined>;
    return admin.listEmailSuppressions({
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.post("/api/v1/admin/email-suppressions", async (request) => {
    const actor = await requireActor(request, "admin");
    const body = (request.body ?? {}) as { email?: string; reason?: string };
    return admin.addEmailSuppression(actor.userId, String(body.email ?? ""), String(body.reason ?? "manual"));
  });

  app.delete("/api/v1/admin/email-suppressions", async (request) => {
    const actor = await requireActor(request, "admin");
    const query = request.query as Record<string, string | undefined>;
    return admin.removeEmailSuppression(actor.userId, String(query.email ?? ""));
  });
}
