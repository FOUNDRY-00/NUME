/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * NUME server entry point.
 * Phase 3: identity module registered; migrations run at startup.
 */
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import {
  AppError,
  allMigrations,
  createDbPool,
  createLogger,
  createMetrics,
  createRateLimiter,
  createReadRoutingPool,
  createResilientPool,
  createCircuitBreaker,
  createSecretVault,
  createSharedRateLimiter,
  runMigrations,
  rateLimitedError,
  forbiddenError,
  type DbPool,
  type Logger,
  type Metrics,
} from "@nume/core";
import { loadConfig, type ServerConfig } from "./shared/config.js";
import { buildHealthResponse, SERVER_VERSION } from "./health.js";
import { createIdentityService } from "./modules/identity/public-api.js";
import { identityRoutes } from "./modules/identity/routes.js";
import { createCommunitiesService } from "./modules/communities/public-api.js";
import { createContentService } from "./modules/content/public-api.js";
import { createDiscussionService } from "./modules/discussion/public-api.js";
import { contentRoutes } from "./modules/content/routes.js";
import { createVotingService } from "./modules/voting/public-api.js";
import { votingRoutes } from "./modules/voting/routes.js";
import { createFeedsService } from "./modules/feeds/public-api.js";
import { feedsRoutes } from "./modules/feeds/routes.js";
import { createSearchService } from "./modules/search/public-api.js";
import { searchRoutes } from "./modules/search/routes.js";
import { createModerationService } from "./modules/moderation/public-api.js";
import { moderationRoutes } from "./modules/moderation/routes.js";
import { createNotificationsService } from "./modules/notifications/public-api.js";
import { notificationsRoutes } from "./modules/notifications/routes.js";
import { createMediaService, IMAGE_MIMES, VIDEO_MIMES } from "./modules/media/public-api.js";
import { mediaRoutes } from "./modules/media/routes.js";
import { createAdminService } from "./modules/admin/public-api.js";
import { adminRoutes } from "./modules/admin/routes.js";
import { webRoutes, defaultWebRoot } from "./web.js";
import { createDeveloperService } from "./modules/developer/public-api.js";
import { developerRoutes } from "./modules/developer/routes.js";
import { createTrustService } from "./modules/trust/public-api.js";
import { trustRoutes } from "./modules/trust/routes.js";
import { createOauthService } from "./modules/oauth/public-api.js";
import { oauthRoutes } from "./modules/oauth/routes.js";
import { createRealtimeService } from "./modules/realtime/public-api.js";
import { realtimeRoutes } from "./modules/realtime/routes.js";
import { createFederationService } from "./modules/federation/public-api.js";
import { federationRoutes } from "./modules/federation/routes.js";
import { createCollabService } from "./modules/collab/public-api.js";
import { collabRoutes } from "./modules/collab/routes.js";
import { communitiesRoutes } from "./modules/communities/routes.js";

export interface BuiltServer {
  app: FastifyInstance;
  config: ServerConfig;
  logger: Logger;
  pool: DbPool | null;
  metrics: Metrics;
}

export function buildServer(env: NodeJS.ProcessEnv = process.env): BuiltServer {
  const config = loadConfig(env);
  const logger = createLogger(config.logLevel);
  const metrics = createMetrics();
  const startedAtMs = Date.now();
  // Phase 23: scale-out plumbing — read routing to an optional replica,
  // a circuit breaker that fails fast when the database is struggling,
  // and a vault for secrets at rest.
  const primaryPool = config.databaseUrl ? createDbPool(config.databaseUrl) : null;
  const replicaPool = config.databaseReplicaUrl ? createDbPool(config.databaseReplicaUrl) : null;
  const dbBreaker = createCircuitBreaker({ threshold: config.dbBreakerThreshold });
  const pool = primaryPool
    ? createResilientPool(createReadRoutingPool({ primary: primaryPool, replica: replicaPool }), dbBreaker)
    : null;

  const app = Fastify({
    logger: false,
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
    connectionTimeout: 30000,
    keepAliveTimeout: 72000,
  });

  app.addHook("onRequest", async (request) => {
    (request as unknown as { _numeStart: bigint })._numeStart = process.hrtime.bigint();
  });
  app.addHook("onResponse", async (request, reply) => {
    const start = (request as unknown as { _numeStart?: bigint })._numeStart;
    if (start === undefined) return;
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    const route = request.routeOptions?.url ?? "unmatched";
    metrics.httpRequestDuration.observe(
      { method: request.method, route, status: String(reply.statusCode) },
      seconds,
    );
    metrics.httpRequestsTotal.inc({ method: request.method, route, status: String(reply.statusCode) });
  });

  // Phase 15+: baseline security headers and CSP on every response.
  app.addHook("onSend", async (_request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    if (config.nodeEnv !== "development") {
      reply.header("X-Frame-Options", "DENY");
    }
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (!reply.hasHeader("Content-Security-Policy")) {
      const frameAncestors = config.nodeEnv === "development" ? "*" : "'none'";
      reply.header(
        "Content-Security-Policy",
        `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors ${frameAncestors}; base-uri 'self'; form-action 'self'`,
      );
    }
    if (config.nodeEnv === "production") {
      reply.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
  });

  // Production CSRF protection: reject cross-site cookie-authenticated mutations.
  let publicHost = "";
  try {
    publicHost = new URL(config.publicBaseUrl).host.toLowerCase();
  } catch {
    publicHost = "";
  }
  app.addHook("onRequest", async (request) => {
    const method = request.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) return;
    const cookieHeader = request.headers.cookie ?? "";
    if (!cookieHeader.includes("nume_session=")) return;
    const path = (request.url.split("?")[0] ?? "");
    if (path.startsWith("/api/v1/federation/") || path.endsWith("/inbox") || path === "/api/v1/oauth/token") return;

    const fetchSite = request.headers["sec-fetch-site"];
    if (fetchSite === "cross-site") {
      throw forbiddenError("Cross-origin request rejected");
    }
    const rawOrigin = request.headers.origin ?? request.headers.referer;
    if (typeof rawOrigin === "string" && rawOrigin.length > 0) {
      let originHost = "";
      try {
        originHost = new URL(rawOrigin).host.toLowerCase();
      } catch {
        throw forbiddenError("Invalid request origin");
      }
      const forwardedHost = Array.isArray(request.headers["x-forwarded-host"])
        ? request.headers["x-forwarded-host"][0]
        : request.headers["x-forwarded-host"];
      const reqHost = (forwardedHost ?? request.headers.host ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
      const allowed = new Set([reqHost, publicHost].filter(Boolean));
      if (!allowed.has(originHost)) {
        throw forbiddenError("Cross-origin request rejected");
      }
    }
  });

  // Phase 15: per-IP throttle on authentication endpoints (blast-radius
  // control for credential stuffing; login itself keeps its stricter,
  // DB-backed Phase 3 limit).
  // Phase 23: the auth throttle is now shared across nodes via shared_kv
  // (in-memory fallback for no-DB mode).
  const authLimiter = pool ? createSharedRateLimiter(pool) : createRateLimiter(60000);
  app.addHook("onRequest", async (request, reply) => {
    const path = request.url.split("?")[0];
    if (path.startsWith("/api/v1/auth/")) {
      const decision = await authLimiter.check(request.ip, 240);
      if (!decision.allowed) {
        reply.header("Retry-After", String(decision.retryAfterSeconds));
        throw rateLimitedError(decision.retryAfterSeconds);
      }
    }
  });

  app.get("/healthz", async () => buildHealthResponse(Date.now(), startedAtMs));

  app.get("/api/v1/status", async () => ({
    ok: true,
    version: SERVER_VERSION,
    dbConfigured: Boolean(pool),
    mode: pool ? "full" : "no-db",
  }));

  app.get("/readyz", async (_request, reply) => {
    if (!pool) {
      if (config.nodeEnv === "production") {
        void reply.status(503);
        return { status: "unavailable", db: "not_configured" };
      }
      return { status: "ready", db: "not_configured" };
    }
    try {
      await pool.query('SELECT 1');
      return { status: "ready", db: "ok" };
    } catch (err) {
      logger.error("readiness database check failed", { err: String(err) });
      void reply.status(503);
      return { status: "unavailable", db: "error" };
    }
  });

  app.get("/metrics", async (_request, reply) => {
    void reply.type("text/plain; version=0.0.4");
    return metrics.registry.metrics();
  });

  if (pool) {
    app.addHook("onReady", async () => {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 5; attempt++) {
        try {
          const applied = await runMigrations(pool, allMigrations);
          if (applied.length > 0) logger.info("migrations applied", { count: applied.length });
          return;
        } catch (err) {
          lastErr = err;
          if (attempt < 5) {
            logger.warn("migration attempt failed, retrying", { attempt, err: String(err) });
            await new Promise((r) => setTimeout(r, attempt * 1000));
          }
        }
      }
      throw lastErr;
    });
    const apps = createOauthService(pool);

    // Phase 24: API-wide OAuth scope enforcement. Bearer tokens from OAuth
    // apps need `read` for GET/HEAD/OPTIONS and `write` for anything
    // mutating, on every API route. Session cookies and anonymous traffic
    // are unaffected; invalid tokens stay a per-route concern.
    app.addHook("onRequest", async (request) => {
      const header = request.headers.authorization;
      if (!header || !header.startsWith("Bearer ")) return;
      const token = header.slice(7);
      if (!token.startsWith("nume_oat_")) return;
      const path = request.url.split("?")[0];
      if (path.startsWith("/api/v1/oauth/")) return;
      const resolved = await apps.resolveToken(token);
      if (!resolved) return;
      const scopes = (resolved as { scopes?: string[] }).scopes ?? [];
      const method = request.method.toUpperCase();
      const needed = method === "GET" || method === "HEAD" || method === "OPTIONS" ? "read" : "write";
      if (!scopes.includes(needed)) {
        throw forbiddenError("OAuth token lacks the '" + needed + "' scope");
      }
    });

    const identity = createIdentityService(pool, { appSecret: config.appSecret });
    void app.register(identityRoutes, {
      service: identity,
      secureCookies: config.nodeEnv === "production",
      exposeVerificationTokens: config.nodeEnv !== "production",
    });
    const communities = createCommunitiesService(pool);
    void app.register(communitiesRoutes, { communities, identity, secureCookies: config.nodeEnv === "production" });
    const content = createContentService(pool, { communities });
    const discussion = createDiscussionService(pool, { communities });
    void app.register(contentRoutes, {
      content,
      discussion,
      identity,
      secureCookies: config.nodeEnv === "production",
    });
    const voting = createVotingService(pool, { communities });
    void app.register(votingRoutes, { voting, identity });

    const feeds = createFeedsService(pool);
    void app.register(feedsRoutes, { feeds, identity });

    const search = createSearchService(pool);
    void app.register(searchRoutes, { search, identity });

    const moderation = createModerationService(pool, { communities });
    void app.register(moderationRoutes, { moderation, identity, communities });

    const notifications = createNotificationsService(pool);
    void app.register(notificationsRoutes, { notifications, identity });

    for (const mime of IMAGE_MIMES) {
      app.addContentTypeParser(mime, { parseAs: "buffer", bodyLimit: 10 * 1024 * 1024 }, (_request, body, done) => {
        done(null, body);
      });
    }
    for (const mime of VIDEO_MIMES) {
      app.addContentTypeParser(mime, { parseAs: "buffer", bodyLimit: 200 * 1024 * 1024 }, (_request, body, done) => {
        done(null, body);
      });
    }
    // Phase 22: ActivityPub content types parse as raw strings.
    for (const mime of ["application/activity+json", "application/ld+json"]) {
      app.addContentTypeParser(mime, { parseAs: "string", bodyLimit: 1024 * 1024 }, (_request, body, done) => {
        done(null, body);
      });
    }
    const media = createMediaService(pool, { mediaRoot: config.mediaRoot, communities });
    void app.register(mediaRoutes, { media, identity });

    const admin = createAdminService(pool);
    void app.register(adminRoutes, { admin, identity });

    const developer = createDeveloperService(pool, createRateLimiter());
    void app.register(developerRoutes, { developer, identity });

    const trust = createTrustService(pool);
    void app.register(trustRoutes, { trust, identity });

    // Phase 25: CRDT collaborative drafts.
    const collab = createCollabService(pool);
    void app.register(collabRoutes, { collab, identity });

    // Phase 20: OAuth apps/webhooks + real-time SSE stream.
    void app.register(oauthRoutes, { apps, identity });
    const realtime = createRealtimeService(pool);
    void app.register(realtimeRoutes, { realtime, identity, apps });

    // Phase 22: opt-in ActivityPub federation spike.
    const vault = createSecretVault(config.appSecret);
    const federation = createFederationService(pool, { publicBaseUrl: config.publicBaseUrl, vault });
    void app.register(federationRoutes, { federation, identity });
  }

  // Phase 17: host the zero-dependency web client (registered last so
  // API routes always win).
  void app.register(webRoutes, { root: defaultWebRoot() });

  app.setErrorHandler((err: any, request, reply) => {
    if (err instanceof AppError) {
      void reply.status(err.httpStatus).send({
        error: { code: err.code, message: err.message, details: err.details, requestId: request.id },
      });
      return;
    }
    if (err.statusCode === 400 || err.statusCode === 413 || err.statusCode === 415) {
      void reply.status(400).send({
        error: { code: "VALIDATION_FAILED", message: "Invalid request", requestId: request.id },
      });
      return;
    }
    logger.error("unhandled error", { err: err.message, requestId: request.id });
    void reply.status(500).send({
      error: { code: "INTERNAL", message: "Internal server error", requestId: request.id },
    });
  });

  app.addHook("onClose", async () => {
    if (primaryPool) await primaryPool.end();
    if (replicaPool) await replicaPool.end();
  });

  return { app, config, logger, pool, metrics };
}

const scriptPath = (process.argv[1] ?? "").replace(/\\/g, "/");
const isDirectRun = scriptPath.endsWith("main.ts") || scriptPath.endsWith("main.js");

if (isDirectRun) {
  const { app, config, logger } = buildServer();
  app
    .listen({ port: config.port, host: "0.0.0.0" })
    .then(() => logger.info("server started", { port: config.port, env: config.nodeEnv }))
    .catch((err) => {
      logger.error("failed to start", { err: String(err) });
      process.exit(1);
    });
  // Phase 16: graceful shutdown — stop accepting connections, drain
  // in-flight requests, close the pool (onClose hook).
  const shutdown = async (signal: string) => {
    logger.info("shutting down", { signal });
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      logger.error("shutdown failed", { err: String(err) });
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
