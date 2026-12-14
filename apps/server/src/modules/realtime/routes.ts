/** HTTP layer for the real-time SSE stream (API v1, Phase 20). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { forbiddenError, unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { RealtimeService } from "./public-api.js";
import type { OauthService } from "../oauth/public-api.js";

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

export interface RealtimeRoutesOptions {
  realtime: RealtimeService;
  identity: IdentityService;
  apps: OauthService;
}

export async function realtimeRoutes(app: FastifyInstance, opts: RealtimeRoutesOptions): Promise<void> {
  const { realtime, identity, apps } = opts;

  async function resolveViewer(request: FastifyRequest): Promise<{ userId: string; via: "session" | "oauth" }> {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    if (token.startsWith("nume_oat_")) {
      const resolved = await apps.resolveToken(token);
      if (!resolved) throw unauthenticatedError("Invalid or expired OAuth token");
      if (!resolved.scopes.includes("read")) throw forbiddenError("OAuth token lacks the 'read' scope");
      return { userId: resolved.userId, via: "oauth" };
    }
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return { userId: session.userId, via: "session" };
  }

  /** Bootstrap cursor so clients can resume after a reconnect. */
  app.get("/api/v1/realtime/cursor", async (request) => {
    const viewer = await resolveViewer(request);
    return realtime.latestNotification(viewer.userId);
  });

  /** Poll-style replay of missed events (also used by tests and thin clients). */
  app.get("/api/v1/realtime/events", async (request) => {
    const viewer = await resolveViewer(request);
    const query = request.query as { since?: string; limit?: string };
    let since: Date | null = null;
    if (query.since) {
      since = new Date(query.since);
      if (isNaN(since.getTime())) throw validationError("invalid since timestamp");
    }
    return realtime.listSince(viewer.userId, since, query.limit !== undefined ? Number(query.limit) : 50);
  });

  /**
   * Server-Sent Events stream. Auth via session cookie or OAuth bearer
   * token. Events: hello, notification, heartbeat. Reconnect with the
   * latest event's createdAt as ?since= to resume without gaps.
   */
  app.get("/api/v1/realtime/stream", async (request, reply) => {
    const viewer = await resolveViewer(request);
    const query = request.query as { since?: string };
    let since: Date | null = null;
    if (query.since) {
      since = new Date(query.since);
      if (isNaN(since.getTime())) throw validationError("invalid since timestamp");
    }
    // Take over the raw socket: Fastify must not serialize this response.
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    let closed = false;
    raw.on("close", () => {
      closed = true;
    });
    const send = (event: string, data: unknown) => {
      if (!closed) raw.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
    };
    send("hello", { userId: viewer.userId, via: viewer.via, since: since ? since.toISOString() : null });
    void (async () => {
      let lastBeat = Date.now();
      while (!closed) {
        try {
          const { events } = await realtime.listSince(viewer.userId, since, 50);
          for (const e of events) {
            send("notification", e);
            since = new Date(e.createdAt);
          }
        } catch {
          // transient DB errors must not tear down the stream
        }
        if (Date.now() - lastBeat >= 15000) {
          lastBeat = Date.now();
          send("heartbeat", { t: new Date().toISOString() });
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    })();
  });
}
