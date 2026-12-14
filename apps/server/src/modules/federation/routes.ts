/** HTTP layer for the federation module (ActivityPub + WebFinger). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { AP_CONTENT_TYPE, forbiddenError, unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { FederationService } from "./public-api.js";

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

export interface FederationRoutesOptions {
  federation: FederationService;
  identity: IdentityService;
}

export async function federationRoutes(app: FastifyInstance, opts: FederationRoutesOptions): Promise<void> {
  const { federation, identity } = opts;

  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }

  async function requireFederationEnabled() {
    if (!(await federation.isEnabled())) throw forbiddenError("Federation is disabled on this server");
  }

  app.get("/.well-known/webfinger", async (request, reply) => {
    await requireFederationEnabled();
    const query = request.query as { resource?: string };
    const jrd = await federation.webfinger(String(query.resource ?? ""));
    if (!jrd) {
      void reply.status(404);
      return { error: { code: "NOT_FOUND", message: "Resource not found" } };
    }
    void reply.type("application/jrd+json");
    return jrd;
  });

  app.get("/api/v1/ap/users/:username", async (request, reply) => {
    await requireFederationEnabled();
    const params = request.params as { username?: string };
    const actor = await federation.getActor(String(params.username ?? ""));
    if (!actor) {
      void reply.status(404);
      return { error: { code: "NOT_FOUND", message: "Actor not found" } };
    }
    void reply.type(AP_CONTENT_TYPE);
    return actor;
  });

  app.get("/api/v1/ap/users/:username/outbox", async (request, reply) => {
    await requireFederationEnabled();
    const params = request.params as { username?: string };
    const outbox = await federation.getOutbox(String(params.username ?? ""));
    if (!outbox) {
      void reply.status(404);
      return { error: { code: "NOT_FOUND", message: "Actor not found" } };
    }
    void reply.type(AP_CONTENT_TYPE);
    return outbox;
  });

  app.post("/api/v1/ap/users/:username/inbox", async (request, reply) => {
    await requireFederationEnabled();
    const params = request.params as { username?: string };
    const username = String(params.username ?? "");
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(request.headers)) headers[k] = Array.isArray(v) ? v[0] : v;
    const body = typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {});
    const verdict = await federation.verifyInboxPost(username, {
      method: request.method,
      path: request.raw.url ?? request.url,
      headers,
      body,
    });
    let activity: Record<string, unknown>;
    try {
      activity = JSON.parse(body) as Record<string, unknown>;
    } catch {
      throw validationError("Body must be a JSON activity");
    }
    const result = await federation.receiveActivity(username, verdict.actorUri, activity);
    void reply.status(202);
    return { accepted: true, ...result };
  });

  // Phase 24: read-only mirror of federated notes.
  app.get("/api/v1/federation/timeline", async (request) => {
    await requireFederationEnabled();
    const query = request.query as { limit?: string };
    return federation.remoteTimeline(query.limit ? Number(query.limit) : 50);
  });

  app.post("/api/v1/me/federation/follow", async (request) => {
    const session = await requireAuth(request);
    await requireFederationEnabled();
    const body = (request.body ?? {}) as { actorUri?: string };
    return federation.followRemote(session.userId, String(body.actorUri ?? ""));
  });

  app.get("/api/v1/me/federation/follows", async (request) => {
    const session = await requireAuth(request);
    await requireFederationEnabled();
    return federation.listFollows(session.userId);
  });
}
