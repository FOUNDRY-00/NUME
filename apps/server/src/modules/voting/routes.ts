/** HTTP layer for the voting module (API v1). */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { unauthenticatedError } from "@nume/core";
import type { IdentityService } from "../identity/public-api.js";
import type { VotingService, VoteValue } from "./public-api.js";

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

function parseVoteValue(v: unknown): number {
  const n = Number(v);
  if (n > 0) return 1;
  if (n < 0) return -1;
  return 0;
}

export interface VotingRoutesOptions {
  voting: VotingService;
  identity: IdentityService;
}

export async function votingRoutes(app: FastifyInstance, opts: VotingRoutesOptions): Promise<void> {
  const { voting, identity } = opts;
  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies["nume_session"] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await identity.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return session;
  }

  app.post("/api/v1/posts/:id/vote", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { value?: number };
    return voting.castVote(session.userId, "post", String(params.id ?? ""), parseVoteValue(body.value) as VoteValue);
  });

  app.get("/api/v1/posts/:id/vote", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    return voting.getMyVote(session.userId, "post", String(params.id ?? ""));
  });

  app.post("/api/v1/comments/:id/vote", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    const body = (request.body ?? {}) as { value?: number };
    return voting.castVote(session.userId, "comment", String(params.id ?? ""), parseVoteValue(body.value) as VoteValue);
  });

  app.get("/api/v1/comments/:id/vote", async (request) => {
    const session = await requireAuth(request);
    const params = request.params as { id?: string };
    return voting.getMyVote(session.userId, "comment", String(params.id ?? ""));
  });
}
