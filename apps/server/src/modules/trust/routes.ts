/** HTTP layer for the trust module (admin-gated, Phase 18). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { forbiddenError, unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { TrustService } from "./public-api.js";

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TrustRoutesOptions {
  trust: TrustService;
  identity: IdentityService;
}

export async function trustRoutes(app: FastifyInstance, opts: TrustRoutesOptions): Promise<void> {
  const { trust, identity } = opts;

  async function requireAdmin(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"];
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    const roles = await trust.rolesOf(session.userId);
    if (roles.indexOf("admin") === -1) throw forbiddenError("Platform admin access required");
    return session;
  }

  app.get("/api/v1/admin/users/:id/trust", async (request) => {
    await requireAdmin(request);
    const params = request.params as { id?: string };
    const id = String(params.id ?? "");
    if (!UUID_RE.test(id)) throw validationError("id must be a valid uuid");
    return trust.get(id);
  });

  app.post("/api/v1/admin/users/:id/trust/recompute", async (request) => {
    await requireAdmin(request);
    const params = request.params as { id?: string };
    const id = String(params.id ?? "");
    if (!UUID_RE.test(id)) throw validationError("id must be a valid uuid");
    return trust.recompute(id);
  });
}
