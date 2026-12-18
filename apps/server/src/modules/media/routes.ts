/** HTTP layer for the media module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import { isValidMediaId } from "./public-api.js";
import type { MediaService } from "./public-api.js";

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

export interface MediaRoutesOptions {
  media: MediaService;
  identity: IdentityService;
}

export async function mediaRoutes(app: FastifyInstance, opts: MediaRoutesOptions): Promise<void> {
  const { media, identity } = opts;
  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }

  app.post("/api/v1/media", async (request, reply) => {
    const session = await requireAuth(request);
    const rawMime = request.headers["content-type"];
    const mime = Array.isArray(rawMime) ? rawMime[0] : rawMime;
    const normalized = typeof mime === "string" ? mime.split(";")[0]?.trim() ?? "" : undefined;
    const result = await media.upload(session.userId, { mime: normalized, bytes: request.body });
    void reply.status(201);
    return result;
  });

  app.get("/api/v1/media/:id", async (request, reply) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const id = String(params.id ?? "");
    if (!isValidMediaId(id)) throw validationError("Invalid media id");
    const file = await media.openForViewer(id, session.userId);
    void reply
      .type(file.mime)
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Cache-Control", "private, max-age=3600");
    return file.bytes;
  });

  app.get("/api/v1/media/:id/thumb", async (request, reply) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const id = String(params.id ?? "");
    if (!isValidMediaId(id)) throw validationError("Invalid media id");
    const file = await media.openThumbnailForViewer(id, session.userId);
    void reply
      .type(file.mime)
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Cache-Control", "private, max-age=3600");
    return file.bytes;
  });

  app.delete("/api/v1/media/:id", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const id = String(params.id ?? "");
    if (!isValidMediaId(id)) throw validationError("Invalid media id");
    return media.remove(session.userId, id);
  });

  // Phase 21: avatar wiring.
  app.put("/api/v1/me/avatar", async (request) => {
    const session = await requireAuth(request);
    const rawMime = request.headers["content-type"];
    const mime = Array.isArray(rawMime) ? rawMime[0] : rawMime;
    const normalized = typeof mime === "string" ? mime.split(";")[0]?.trim() ?? "" : undefined;
    return media.setAvatar(session.userId, { mime: normalized, bytes: request.body });
  });

  app.delete("/api/v1/me/avatar", async (request) => {
    const session = await requireAuth(request);
    return media.clearAvatar(session.userId);
  });

  // Public: profile avatars are readable without a session.
  app.get("/api/v1/users/:username/avatar", async (request, reply) => {
    const params = request.params as { username?: string };
    const avatar = await media.getAvatarByUsername(String(params.username ?? ""));
    void reply
      .type(avatar.mime)
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("Cache-Control", "public, max-age=300");
    return avatar.bytes;
  });
}
