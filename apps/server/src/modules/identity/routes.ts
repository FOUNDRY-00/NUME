/** HTTP layer for the identity module (API v1). */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { unauthenticatedError } from "@nume/core";
import type { IdentityService } from './service.js';

const COOKIE_NAME = 'nume_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function setSessionCookie(reply: FastifyReply, token: string, secure: boolean): void {
  let cookie = COOKIE_NAME + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + String(SESSION_TTL_SECONDS);
  if (secure) cookie += "; Secure";
  reply.header('Set-Cookie', cookie);
}

function clearSessionCookie(reply: FastifyReply, secure: boolean): void {
  let cookie = COOKIE_NAME + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
  if (secure) cookie += "; Secure";
  reply.header('Set-Cookie', cookie);
}

function bearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.slice(7);
  return null;
}

export interface IdentityRoutesOptions {
  service: IdentityService;
  secureCookies: boolean;
  /** Phase 17: verification tokens are never returned in production. */
  exposeVerificationTokens?: boolean;
}

export async function identityRoutes(app: FastifyInstance, opts: IdentityRoutesOptions): Promise<void> {
  const { service, secureCookies } = opts;

  async function requireAuth(request: FastifyRequest) {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies[COOKIE_NAME] ?? bearerToken(request);
    if (!token) throw unauthenticatedError();
    const session = await service.validateSession(token);
    if (!session) throw unauthenticatedError("Session invalid or expired");
    return { session, token };
  }

  app.post("/api/v1/auth/register", async (request, reply) => {
    const body = (request.body ?? {}) as { email?: string; username?: string; password?: string; pow?: { challenge?: string; nonce?: string } };
    const result = await service.register({
      email: String(body.email ?? ""),
      username: String(body.username ?? ""),
      password: String(body.password ?? ""),
      ip: request.ip,
      pow: body.pow && body.pow.challenge && body.pow.nonce
        ? { challenge: String(body.pow.challenge), nonce: String(body.pow.nonce) }
        : null,
    });
    void reply.status(201);
    return {
      user: { id: result.userId, email: result.email, username: result.username },
      ...(opts.exposeVerificationTokens === false
        ? {}
        : { verificationToken: result.verificationToken }),
    };
  });

  app.get("/api/v1/auth/pow-status", async () => {
    return service.powStatus();
  });

  app.get("/api/v1/auth/pow-challenge", async () => {
    return service.issuePowChallenge();
  });

  app.get("/api/v1/auth/verify-email", async (request) => {
    const query = request.query as { token?: string };
    const result = await service.verifyEmail(String(query.token ?? ""));
    return { verified: true, userId: result.userId };
  });

  app.post("/api/v1/auth/login", async (request, reply) => {
    const body = (request.body ?? {}) as {
      identifier?: string;
      password?: string;
      totpCode?: string;
    };
    const result = await service.login({
      identifier: String(body.identifier ?? ""),
      password: String(body.password ?? ""),
      totpCode: body.totpCode ? String(body.totpCode) : null,
      ip: request.ip,
      userAgent: Array.isArray(request.headers["user-agent"])
        ? request.headers["user-agent"].join(", ")
        : request.headers["user-agent"] ?? null,
    });
    setSessionCookie(reply, result.sessionToken, secureCookies);
    return { user: result.user, expiresAt: result.expiresAt };
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies[COOKIE_NAME] ?? bearerToken(request);
    if (token) await service.logout(token);
    clearSessionCookie(reply, secureCookies);
    return { ok: true };
  });

  app.post("/api/v1/auth/resend-verification", async (request) => {
    const { session } = await requireAuth(request);
    return service.resendVerification(session.userId, session.email);
  });

  app.post("/api/v1/auth/password-recovery/request", async (request) => {
    const body = (request.body ?? {}) as { identifier?: string };
    return service.requestPasswordReset(String(body.identifier ?? ""));
  });

  app.post("/api/v1/auth/password-recovery/confirm", async (request) => {
    const body = (request.body ?? {}) as { token?: string; newPassword?: string };
    return service.confirmPasswordReset(String(body.token ?? ""), String(body.newPassword ?? ""));
  });

  app.get("/api/v1/me", async (request) => {
    const { session } = await requireAuth(request);
    return service.me(session.userId);
  });

  app.patch("/api/v1/me", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as {
      displayName?: string;
      bio?: string;
      privacy?: { profileVisibility?: string };
    };
    return service.updateProfile(session.userId, {
      displayName: body.displayName,
      bio: body.bio,
      privacy: body.privacy,
    });
  });

  app.delete("/api/v1/me", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as { password?: string };
    return service.deleteAccount(session.userId, String(body.password ?? ""));
  });

  app.get("/api/v1/me/export", async (request) => {
    const { session } = await requireAuth(request);
    return service.exportData(session.userId);
  });

  app.post("/api/v1/me/mfa/enable", async (request) => {
    const { session } = await requireAuth(request);
    return service.enableMfa(session.userId);
  });

  app.post("/api/v1/me/mfa/activate", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as { code?: string };
    return service.activateMfa(session.userId, String(body.code ?? ""));
  });

  app.post("/api/v1/me/mfa/disable", async (request) => {
    const { session } = await requireAuth(request);
    const body = (request.body ?? {}) as { password?: string };
    return service.disableMfa(session.userId, String(body.password ?? ""));
  });

  app.post("/api/v1/users/:username/follow", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { username?: string };
    return service.followUser(session.userId, String(params.username ?? ""));
  });

  app.delete("/api/v1/users/:username/follow", async (request) => {
    const { session } = await requireAuth(request);
    const params = request.params as { username?: string };
    return service.unfollowUser(session.userId, String(params.username ?? ""));
  });

  app.get("/api/v1/me/following", async (request) => {
    const { session } = await requireAuth(request);
    const query = request.query as { limit?: string };
    return service.listFollowing(session.userId, query.limit ? Number(query.limit) : undefined);
  });
  app.get("/api/v1/users/:username", async (request) => {
    const params = request.params as { username?: string };
    let authenticated = false;
    try {
      await requireAuth(request);
      authenticated = true;
    } catch {
      authenticated = false;
    }
    return service.getPublicProfile(String(params.username ?? ""), authenticated);
  });
}
