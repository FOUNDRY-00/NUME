/** HTTP layer for the developer API (API v1, Phase 14). */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import { limitsForTier, API_KEY_PREFIX } from "./public-api.js";
import type { DeveloperService } from "./public-api.js";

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

export interface DeveloperRoutesOptions {
  developer: DeveloperService;
  identity: IdentityService;
}

export async function developerRoutes(app: FastifyInstance, opts: DeveloperRoutesOptions): Promise<void> {
  const { developer, identity } = opts;

  async function requireSession(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }

  /** Authenticate an API key and enforce its tier limits. */
  async function requireApiKey(request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers.authorization;
    if (!header || !header.startsWith("Bearer ") || !header.slice(7).trim().startsWith(API_KEY_PREFIX)) {
      throw unauthenticatedError("A developer API key is required");
    }
    const resolved = await developer.resolveKey(header.slice(7).trim());
    if (!resolved) throw unauthenticatedError("Invalid or revoked API key");
    const { limits, remaining } = await developer.checkRate(resolved.key.id, resolved.key.tier);
    reply.header("X-RateLimit-Limit", String(limits.perMinute));
    reply.header("X-RateLimit-Remaining", String(remaining));
    return resolved;
  }

  // --- key management (session-authenticated) ---

  app.post("/api/v1/me/api-keys", async (request, reply) => {
    const session = await requireSession(request);
    const body = (request.body ?? {}) as { name?: string };
    const result = await developer.createKey(session.userId, String(body.name ?? ""));
    void reply.status(201);
    return result;
  });

  app.get("/api/v1/me/api-keys", async (request) => {
    const session = await requireSession(request);
    return developer.listKeys(session.userId);
  });

  app.delete("/api/v1/me/api-keys/:id", async (request) => {
    const session = await requireSession(request);
    const params = request.params as { id?: string };
    return developer.revokeKey(session.userId, String(params.id ?? ""));
  });

  app.get("/api/v1/me/api-keys/:id/usage", async (request) => {
    const session = await requireSession(request);
    const params = request.params as { id?: string };
    const query = request.query as { days?: string };
    return developer.usage(session.userId, String(params.id ?? ""), query.days !== undefined ? Number(query.days) : 7);
  });

  // --- developer API (key-authenticated, rate-limited per tier) ---

  app.get("/api/v1/dev/ping", async (request, reply) => {
    await requireApiKey(request, reply);
    return { pong: true };
  });

  app.get("/api/v1/dev/me", async (request, reply) => {
    const resolved = await requireApiKey(request, reply);
    return {
      user: resolved.user,
      key: { id: resolved.key.id, name: resolved.key.name, tier: resolved.key.tier },
    };
  });

  app.get("/api/v1/dev/rate-limits", async (request, reply) => {
    const resolved = await requireApiKey(request, reply);
    return { tier: resolved.key.tier, limits: limitsForTier(resolved.key.tier) };
  });
}
