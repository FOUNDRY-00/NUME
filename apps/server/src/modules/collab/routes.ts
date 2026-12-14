/** HTTP layer for the collab module (CRDT drafts). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError, validationError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { CollabService } from "./public-api.js";

const FIELD_RE = /^[a-z][a-z0-9_]{0,30}$/;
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

export interface CollabRoutesOptions {
  collab: CollabService;
  identity: IdentityService;
}

export async function collabRoutes(app: FastifyInstance, opts: CollabRoutesOptions): Promise<void> {
  const { collab, identity } = opts;

  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"];
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }

  function scopeFor(request: FastifyRequest): string {
    const params = request.params as { id?: string };
    const id = String(params.id ?? "");
    if (!UUID_RE.test(id)) throw validationError("Invalid post id");
    const query = request.query as { field?: string };
    const body = (request.body ?? {}) as { field?: string } | null;
    const field = query.field ? String(query.field) : body?.field ?? "body";
    if (!FIELD_RE.test(field)) throw validationError("field must match " + FIELD_RE.source);
    return "post:" + id + ":" + field;
  }

  app.get("/api/v1/posts/:id/draft", async (request) => {
    const session = await requireAuth(request);
    return collab.getDraft(session.userId, scopeFor(request));
  });

  app.put("/api/v1/posts/:id/draft", async (request) => {
    const session = await requireAuth(request);
    const scope = scopeFor(request);
    const body = (request.body ?? {}) as { value?: string; replicaId?: string; lamport?: number; timestampMs?: number };
    return collab.putDraft(session.userId, scope, body);
  });
}
