/** HTTP layer for the notifications module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import { parsePrefsPatch } from "./public-api.js";
import type { NotificationsService } from "./public-api.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

export interface NotificationsRoutesOptions {
  notifications: NotificationsService;
  identity: IdentityService;
}

export async function notificationsRoutes(app: FastifyInstance, opts: NotificationsRoutesOptions): Promise<void> {
  const { notifications, identity } = opts;
  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return { session };
  }

  app.get("/api/v1/me/notifications", async (request) => {
    const { session } = await requireAuth(request);
    const query = request.query as Record<string, string | undefined>;
    return notifications.list(session.userId, {
      unreadOnly: query.unread === "true",
      limit: query.limit !== undefined ? Number(query.limit) : undefined,
      offset: query.offset !== undefined ? Number(query.offset) : undefined,
    });
  });

  app.get("/api/v1/me/notifications/unread-count", async (request) => {
    const { session } = await requireAuth(request);
    return { unread: await notifications.unreadCount(session.userId) };
  });

  app.post("/api/v1/me/notifications/read", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as { ids?: unknown };
    let ids: string[] = [];
    if (body.ids !== undefined && body.ids !== null) {
      if (!Array.isArray(body.ids)) throw validationError("ids must be an array of notification ids");
      ids = body.ids.map((id) => String(id));
      if (ids.some((id) => !UUID_RE.test(id))) throw validationError("ids must be valid uuids");
    }
    return notifications.markRead(session.userId, ids);
  });

  app.get("/api/v1/me/notification-prefs", async (request) => {
    const { session } = await requireAuth(request);
    return notifications.getPrefs(session.userId);
  });

  app.put("/api/v1/me/notification-prefs", async (request) => {
    const { session } = await requireAuth(request);
    const patch = parsePrefsPatch(request.body);
    return notifications.setPrefs(session.userId, patch);
  });
}
