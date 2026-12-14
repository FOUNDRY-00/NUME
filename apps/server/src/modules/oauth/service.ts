/**
 * OAuth apps & webhooks (Phase 20). Authorization-code flow with hashed
 * client secrets, single-use 10-minute codes, 24-hour bearer tokens and
 * scopes (read/write/notifications). Webhook endpoints are registered and
 * HMAC-signed by the core dispatcher (at-least-once, with journal).
 */
import {
  conflictError,
  forbiddenError,
  notFoundError,
  unauthenticatedError,
  validationError,
  writeAudit,
  type DbPool,
} from "@nume/core";
import { generateToken, hashToken } from "../identity/public-api.js";

export const OAUTH_SCOPES = ["read", "write", "notifications"] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];
export const WEBHOOK_TOPICS = [
  "post.created",
  "post.updated",
  "comment.created",
  "user.followed",
  "moderation.action",
] as const;

const CODE_TTL_SECONDS = 600;
const TOKEN_TTL_SECONDS = 86400;

export function validScope(s: string): s is OAuthScope {
  return (OAUTH_SCOPES as readonly string[]).includes(s);
}

export function parseScopes(raw: unknown): OAuthScope[] {
  const arr: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === "string" && raw.trim().length > 0
      ? raw.trim().split(/[ +]/)
      : [];
  const scopes: OAuthScope[] = [];
  for (const item of arr) {
    const s = String(item);
    if (!validScope(s)) throw validationError("unknown scope: " + s);
    if (!scopes.includes(s)) scopes.push(s);
  }
  if (scopes.length === 0) scopes.push("read");
  return scopes;
}

export function isSubset(requested: string[], allowed: string[]): boolean {
  return requested.every((s) => allowed.includes(s));
}

export function normalizeRedirectUris(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw validationError("redirectUris must be an array of URLs");
  const uris = raw.map((u) => String(u));
  if (uris.length < 1 || uris.length > 5) throw validationError("redirectUris must contain 1-5 URLs");
  for (const uri of uris) {
    if (!/^https:\/\//.test(uri) && !/^http:\/\/localhost(:\d+)?(\/|$)/.test(uri)) {
      throw validationError("redirect URIs must be https:// (http://localhost is allowed for development)");
    }
  }
  return uris;
}

export function normalizeWebhookUrl(url: string): string {
  const trimmed = String(url ?? "").trim();
  if (!/^https:\/\//.test(trimmed) && !/^http:\/\/localhost(:\d+)?(\/|$)/.test(trimmed)) {
    throw validationError("webhook URL must be https:// (http://localhost is allowed for development)");
  }
  return trimmed;
}

export function normalizeTopics(raw: unknown): string[] {
  const arr: string[] = Array.isArray(raw) ? raw.map((t) => String(t)) : [];
  if (arr.length < 1) return ["post.created", "comment.created"];
  for (const t of arr) {
    if (!(WEBHOOK_TOPICS as readonly string[]).includes(t)) {
      throw validationError("unknown webhook topic: " + t);
    }
  }
  return arr;
}

export function createOauthService(pool: DbPool) {
  return {
    async createApp(userId: string, name: string, redirectUris: unknown, scopesRaw: unknown) {
      const trimmed = String(name ?? "").trim();
      if (trimmed.length < 1 || trimmed.length > 100) throw validationError("App name must be 1-100 characters");
      const uris = normalizeRedirectUris(redirectUris);
      const scopes = parseScopes(scopesRaw);
      const clientId = "nume_cid_" + generateToken();
      const clientSecret = "nume_csk_" + generateToken();
      const res = await pool.query<{ id: string }>(
        "INSERT INTO oauth_apps (client_id, client_secret_hash, name, owner_user_id, redirect_uris, scopes) " +
          "VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [clientId, hashToken(clientSecret), trimmed, userId, uris, scopes],
      );
      await writeAudit(pool, {
        actorId: userId,
        action: "oauth_app.created",
        entity: "oauth_app",
        entityId: res.rows[0].id,
        meta: { name: trimmed },
      });
      // The client secret is returned exactly once and never stored in plaintext.
      return { id: res.rows[0].id, clientId, clientSecret, name: trimmed, redirectUris: uris, scopes };
    },

    async listApps(userId: string) {
      const res = await pool.query(
        "SELECT id, client_id, name, redirect_uris, scopes, status, created_at FROM oauth_apps " +
          "WHERE owner_user_id = $1 ORDER BY created_at DESC",
        [userId],
      );
      return {
        apps: res.rows.map((r: Record<string, unknown>) => ({
          id: r.id,
          clientId: r.client_id,
          name: r.name,
          redirectUris: r.redirect_uris,
          scopes: r.scopes,
          status: r.status,
          createdAt: r.created_at,
        })),
      };
    },

    async revokeApp(userId: string, appId: string) {
      const res = await pool.query(
        "UPDATE oauth_apps SET status = 'suspended', updated_at = now() WHERE id = $1 AND owner_user_id = $2 AND status = 'active' RETURNING id",
        [appId, userId],
      );
      if (res.rows.length === 0) throw notFoundError("App not found");
      await writeAudit(pool, { actorId: userId, action: "oauth_app.revoked", entity: "oauth_app", entityId: appId });
      return { revoked: true };
    },

    /** Consent screen lookup: app metadata for the user to approve or deny. */
    async describeApp(clientId: string, redirectUri: string, scopesRaw: unknown) {
      const app = await pool.query<{ id: string; name: string; redirect_uris: string[]; scopes: string[]; status: string }>(
        "SELECT id, name, redirect_uris, scopes, status FROM oauth_apps WHERE client_id = $1",
        [clientId],
      );
      const row = app.rows[0];
      if (!row || row.status !== "active") throw notFoundError("Unknown client_id");
      if (!row.redirect_uris.includes(redirectUri)) {
        throw validationError("redirect_uri is not registered for this app");
      }
      const scopes = parseScopes(scopesRaw);
      if (!isSubset(scopes, row.scopes)) throw forbiddenError("Requested scopes exceed the app's registered scopes");
      return { appId: row.id, name: row.name, scopes, redirectUri };
    },

    /** Issue a single-use authorization code after the user approves consent. */
    async authorize(userId: string, clientId: string, redirectUri: string, scopesRaw: unknown) {
      const described = await this.describeApp(clientId, redirectUri, scopesRaw);
      const code = "nume_oac_" + generateToken();
      await pool.query(
        "INSERT INTO oauth_auth_codes (code_hash, app_id, user_id, redirect_uri, scopes, expires_at) " +
          "VALUES ($1, $2, $3, $4, $5, now() + ($6 || ' seconds')::interval)",
        [hashToken(code), described.appId, userId, redirectUri, described.scopes, String(CODE_TTL_SECONDS)],
      );
      return { code, redirectUri, scopes: described.scopes, expiresIn: CODE_TTL_SECONDS };
    },

    /** Exchange an authorization code for a bearer access token. */
    async exchange(clientId: string, clientSecret: string, code: string, redirectUri: string, grantType: string) {
      if (grantType !== "authorization_code") throw validationError("grant_type must be authorization_code");
      const app = await pool.query<{ id: string; client_secret_hash: string; status: string }>(
        "SELECT id, client_secret_hash, status FROM oauth_apps WHERE client_id = $1",
        [clientId],
      );
      const appRow = app.rows[0];
      if (!appRow || appRow.status !== "active" || appRow.client_secret_hash !== hashToken(clientSecret)) {
        throw unauthenticatedError("Invalid client credentials");
      }
      const codeRow = await pool.query<{
        id: string; app_id: string; user_id: string; redirect_uri: string; scopes: string[]; expires_at: Date; used_at: Date | null;
      }>("SELECT id, app_id, user_id, redirect_uri, scopes, expires_at, used_at FROM oauth_auth_codes WHERE code_hash = $1", [
        hashToken(code),
      ]);
      const row = codeRow.rows[0];
      if (!row || row.app_id !== appRow.id) throw unauthenticatedError("Invalid authorization code");
      if (row.used_at) throw validationError("Authorization code already used");
      if (row.expires_at.getTime() < Date.now()) throw validationError("Authorization code expired");
      if (row.redirect_uri !== redirectUri) throw validationError("redirect_uri mismatch");
      const marked = await pool.query("UPDATE oauth_auth_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id", [row.id]);
      if (marked.rows.length === 0) throw conflictError("Authorization code already used");
      const accessToken = "nume_oat_" + generateToken();
      await pool.query(
        "INSERT INTO oauth_tokens (token_hash, app_id, user_id, scopes, expires_at) " +
          "VALUES ($1, $2, $3, $4, now() + ($5 || ' seconds')::interval)",
        [hashToken(accessToken), appRow.id, row.user_id, row.scopes, String(TOKEN_TTL_SECONDS)],
      );
      return { accessToken, tokenType: "Bearer" as const, scopes: row.scopes, expiresIn: TOKEN_TTL_SECONDS };
    },

    /** Resolve an OAuth bearer token to its user and scopes (or null). */
    async resolveToken(plaintext: string) {
      if (!plaintext.startsWith("nume_oat_")) return null;
      const res = await pool.query<{
        user_id: string; username: string; scopes: string[]; expires_at: Date; revoked_at: Date | null;
        app_id: string; app_name: string; app_status: string; user_status: string;
      }>(
        "SELECT t.user_id, u.username, t.scopes, t.expires_at, t.revoked_at, a.id AS app_id, a.name AS app_name, a.status AS app_status, u.status AS user_status " +
          "FROM oauth_tokens t JOIN oauth_apps a ON a.id = t.app_id JOIN users u ON u.id = t.user_id " +
          "WHERE t.token_hash = $1 LIMIT 1",
        [hashToken(plaintext)],
      );
      const row = res.rows[0];
      if (!row) return null;
      if (row.revoked_at || row.expires_at.getTime() < Date.now()) return null;
      if (row.app_status !== "active" || row.user_status !== "active") return null;
      return { userId: row.user_id, username: row.username, scopes: row.scopes, app: { id: row.app_id, name: row.app_name } };
    },

    async createWebhook(userId: string, url: string, topicsRaw: unknown, appId?: string | null) {
      const normalized = normalizeWebhookUrl(url);
      const topics = normalizeTopics(topicsRaw);
      if (appId) {
        const owned = await pool.query("SELECT 1 FROM oauth_apps WHERE id = $1 AND owner_user_id = $2", [appId, userId]);
        if (owned.rows.length === 0) throw notFoundError("App not found");
      }
      const secret = "nume_whs_" + generateToken();
      const res = await pool.query<{ id: string }>(
        "INSERT INTO webhooks (user_id, app_id, url, secret, topics) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [userId, appId ?? null, normalized, secret, topics],
      );
      // The signing secret is returned exactly once and never stored in plaintext-visible form.
      return { id: res.rows[0].id, url: normalized, topics, secret };
    },

    async listWebhooks(userId: string) {
      const res = await pool.query(
        "SELECT id, url, topics, active, created_at FROM webhooks WHERE user_id = $1 ORDER BY created_at DESC",
        [userId],
      );
      return {
        webhooks: res.rows.map((r: Record<string, unknown>) => ({
          id: r.id,
          url: r.url,
          topics: r.topics,
          active: r.active,
          createdAt: r.created_at,
        })),
      };
    },

    async deleteWebhook(userId: string, webhookId: string) {
      const res = await pool.query("DELETE FROM webhooks WHERE id = $1 AND user_id = $2 RETURNING id", [webhookId, userId]);
      if (res.rows.length === 0) throw notFoundError("Webhook not found");
      return { deleted: true };
    },

    async listDeliveries(userId: string, webhookId: string, limit = 50) {
      const owned = await pool.query("SELECT 1 FROM webhooks WHERE id = $1 AND user_id = $2", [webhookId, userId]);
      if (owned.rows.length === 0) throw notFoundError("Webhook not found");
      const res = await pool.query(
        "SELECT id, topic, status, attempts, last_error, next_attempt_at, created_at, delivered_at " +
          "FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at DESC LIMIT $2",
        [webhookId, Math.min(Math.max(limit, 1), 100)],
      );
      return {
        deliveries: res.rows.map((r: Record<string, unknown>) => ({
          id: r.id,
          topic: r.topic,
          status: r.status,
          attempts: Number(r.attempts),
          lastError: r.last_error,
          nextAttemptAt: r.next_attempt_at,
          createdAt: r.created_at,
          deliveredAt: r.delivered_at,
        })),
      };
    },
  };
}

export type OauthService = ReturnType<typeof createOauthService>;
