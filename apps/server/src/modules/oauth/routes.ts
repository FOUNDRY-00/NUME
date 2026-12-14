/** HTTP layer for OAuth apps, webhooks and the token endpoint (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { OauthService } from "./public-api.js";

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1));
  }
  return out;
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.slice(7);
  return null;
}

export interface OauthRoutesOptions {
  apps: OauthService;
  identity: IdentityService;
}

export async function oauthRoutes(app: FastifyInstance, opts: OauthRoutesOptions): Promise<void> {
  const { apps, identity } = opts;

  async function requireSession(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }

  /** Session OR OAuth bearer token; returns the acting user id. */
  async function requireUser(request: FastifyRequest): Promise<{ userId: string; via: "session" | "oauth" }> {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    if (token.startsWith("nume_oat_")) {
      const resolved = await apps.resolveToken(token);
      if (!resolved) throw unauthenticatedError("Invalid or expired OAuth token");
      return { userId: resolved.userId, via: "oauth" };
    }
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return { userId: session.userId, via: "session" };
  }

  // --- app management (owner's session) ---

  app.post("/api/v1/me/apps", async (request, reply) => {
    const session = await requireSession(request);
    const body = (request.body ?? {}) as { name?: string; redirectUris?: unknown; scopes?: unknown };
    const created = await apps.createApp(session.userId, String(body.name ?? ""), body.redirectUris, body.scopes);
    void reply.status(201);
    return created;
  });

  app.get("/api/v1/me/apps", async (request) => {
    const session = await requireSession(request);
    return apps.listApps(session.userId);
  });

  app.delete("/api/v1/me/apps/:id", async (request) => {
    const session = await requireSession(request);
    const params = request.params as { id?: string };
    return apps.revokeApp(session.userId, String(params.id ?? ""));
  });

  // --- authorization-code flow ---

  app.get("/api/v1/oauth/authorize", async (request) => {
    await requireSession(request);
    const query = request.query as Record<string, string | undefined>;
    const described = await apps.describeApp(String(query.clientId ?? ""), String(query.redirectUri ?? ""), query.scopes ?? null);
    return { app: { clientId: String(query.clientId ?? ""), name: described.name }, scopes: described.scopes, redirectUri: described.redirectUri };
  });

  app.post("/api/v1/oauth/authorize", async (request, reply) => {
    const session = await requireSession(request);
    const body = (request.body ?? {}) as { clientId?: string; redirectUri?: string; scopes?: unknown };
    const result = await apps.authorize(session.userId, String(body.clientId ?? ""), String(body.redirectUri ?? ""), body.scopes);
    void reply.status(201);
    return result;
  });

  app.post("/api/v1/oauth/token", async (request) => {
    const body = (request.body ?? {}) as Record<string, string | undefined>;
    return apps.exchange(
      String(body.clientId ?? ""),
      String(body.clientSecret ?? ""),
      String(body.code ?? ""),
      String(body.redirectUri ?? ""),
      String(body.grantType ?? "authorization_code"),
    );
  });

  app.get("/api/v1/oauth/me", async (request) => {
    const actor = await requireUser(request);
    if (actor.via === "oauth") {
      const token = (request.headers.authorization ?? "").slice(7);
      const resolved = await apps.resolveToken(token);
      return { user: { id: resolved?.userId, username: resolved?.username }, scopes: resolved?.scopes, app: resolved?.app };
    }
    return { user: { id: actor.userId, username: null }, scopes: ["session"], app: null };
  });

  // --- webhook management (owner's session) ---

  app.post("/api/v1/me/webhooks", async (request, reply) => {
    const session = await requireSession(request);
    const body = (request.body ?? {}) as { url?: string; topics?: unknown; appId?: string };
    const created = await apps.createWebhook(session.userId, String(body.url ?? ""), body.topics, body.appId ?? null);
    void reply.status(201);
    return created;
  });

  app.get("/api/v1/me/webhooks", async (request) => {
    const session = await requireSession(request);
    return apps.listWebhooks(session.userId);
  });

  app.delete("/api/v1/me/webhooks/:id", async (request) => {
    const session = await requireSession(request);
    const params = request.params as { id?: string };
    return apps.deleteWebhook(session.userId, String(params.id ?? ""));
  });

  app.get("/api/v1/me/webhooks/:id/deliveries", async (request) => {
    const session = await requireSession(request);
    const params = request.params as { id?: string };
    const query = request.query as { limit?: string };
    return apps.listDeliveries(session.userId, String(params.id ?? ""), query.limit !== undefined ? Number(query.limit) : 50);
  });
}
