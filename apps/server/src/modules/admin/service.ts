/**
 * Admin & platform tooling (Phase 13).
 * Platform stats, user administration, platform roles, runtime settings,
 * the email delivery journal and audit-log inspection.
 */
import {
  conflictError,
  notFoundError,
  validationError,
  writeAudit,
  type DbPool,
} from "@nume/core";

export const SETTING_KEYS = ["registration_open", "maintenance_message", "max_upload_mb"] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export interface SettingsPatch {
  registration_open?: boolean;
  maintenance_message?: string;
  max_upload_mb?: number;
}

const SETTING_DEFAULTS: Record<SettingKey, unknown> = {
  registration_open: true,
  maintenance_message: "",
  max_upload_mb: 200,
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseSettingsPatch(body: unknown): SettingsPatch {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw validationError("Settings body must be a JSON object");
  }
  const raw = body as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.length === 0) throw validationError("No settings provided");
  for (const key of keys) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) {
      throw validationError("Unknown setting: " + key);
    }
  }
  const patch: SettingsPatch = {};
  if (raw.registration_open !== undefined) {
    if (typeof raw.registration_open !== "boolean") throw validationError("registration_open must be a boolean");
    patch.registration_open = raw.registration_open;
  }
  if (raw.maintenance_message !== undefined) {
    if (typeof raw.maintenance_message !== "string") throw validationError("maintenance_message must be a string");
    if (raw.maintenance_message.length > 280) throw validationError("maintenance_message must be at most 280 characters");
    patch.maintenance_message = raw.maintenance_message;
  }
  if (raw.max_upload_mb !== undefined) {
    const n = Number(raw.max_upload_mb);
    if (!Number.isInteger(n) || n < 1 || n > 2048) {
      throw validationError("max_upload_mb must be an integer between 1 and 2048");
    }
    patch.max_upload_mb = n;
  }
  return patch;
}

function clampLimit(limit?: number): number {
  if (limit === undefined || Number.isNaN(limit)) return 25;
  return Math.min(Math.max(Math.trunc(limit), 1), 100);
}

function clampOffset(offset?: number): number {
  if (offset === undefined || Number.isNaN(offset) || offset < 0) return 0;
  return Math.trunc(offset);
}

export function createAdminService(pool: DbPool) {
  function assertUuid(value: string, label: string): void {
    if (!UUID_RE.test(value)) throw validationError(label + " must be a valid uuid");
  }

  async function rolesOf(userId: string): Promise<string[]> {
    const res = await pool.query<{ role: string }>("SELECT role FROM platform_roles WHERE user_id = $1", [userId]);
    return res.rows.map((r) => r.role);
  }

  async function getTarget(userId: string) {
    const res = await pool.query<{ id: string; username: string; email: string; status: string }>(
      "SELECT id, username, email, status FROM users WHERE id = $1",
      [userId],
    );
    const row = res.rows[0];
    if (!row || row.status === 'deleted') throw notFoundError('User not found');
    return row;
  }

  return {
    async roles(userId: string) {
      assertUuid(userId, "userId");
      return { roles: await rolesOf(userId) };
    },

    async platformStats() {
      const sql = [
        "SELECT",
        " (SELECT count(*) FROM users WHERE status = 'active')::int AS users_active,",
        " (SELECT count(*) FROM users WHERE status = 'suspended')::int AS users_suspended,",
        " (SELECT count(*) FROM communities)::int AS communities_total,",
        " (SELECT count(*) FROM posts WHERE status = 'published')::int AS posts_published,",
        " (SELECT count(*) FROM comments WHERE status IN ('active', 'edited'))::int AS comments_active,",
        " (SELECT count(*) FROM votes)::int AS votes_total,",
        " (SELECT count(*) FROM media_files)::int AS media_files,",
        " (SELECT count(*) FROM email_messages WHERE status = 'queued')::int AS emails_queued,",
        " (SELECT count(*) FROM email_messages WHERE status = 'failed')::int AS emails_failed,",
        " (SELECT count(*) FROM outbox WHERE dispatched_at IS NULL)::int AS outbox_pending,",
        " (SELECT count(*) FROM content_reports WHERE status = 'open')::int AS reports_open",
      ].join("");
      const res = await pool.query<Record<string, number>>(sql);
      const row = res.rows[0];
      return {
        users: { active: Number(row.users_active), suspended: Number(row.users_suspended) },
        communities: Number(row.communities_total),
        posts: Number(row.posts_published),
        comments: Number(row.comments_active),
        votes: Number(row.votes_total),
        mediaFiles: Number(row.media_files),
        emails: { queued: Number(row.emails_queued), failed: Number(row.emails_failed) },
        outboxPending: Number(row.outbox_pending),
        openReports: Number(row.reports_open),
      };
    },

    async listUsers(opts: { q?: string; status?: string; limit?: number; offset?: number }) {
      const allowedStatus = ['active', 'suspended', 'deleted'];
      if (opts.status !== undefined && !allowedStatus.includes(opts.status)) {
        throw validationError("status must be one of: active, suspended, deleted");
      }
      const conds: string[] = [];
      const params: unknown[] = [];
      if (opts.q !== undefined && opts.q.length > 0) {
        params.push("%" + opts.q + "%");
        conds.push('(u.username ILIKE $' + params.length + ' OR u.email ILIKE $' + params.length + ')');
      }
      if (opts.status !== undefined) {
        params.push(opts.status);
        conds.push('u.status = $' + params.length);
      }
      const where = conds.length > 0 ? 'WHERE ' + conds.join(' AND ') : '';
      params.push(clampLimit(opts.limit));
      const limIdx = params.length;
      params.push(clampOffset(opts.offset));
      const offIdx = params.length;
      const sql = [
        'SELECT u.id, u.username, u.email, u.status, u.email_verified_at, u.created_at, ',
        'count(*) OVER() AS total, ',
        'ARRAY(SELECT pr.role FROM platform_roles pr WHERE pr.user_id = u.id) AS roles ',
        'FROM users u ',
        where,
        ' ORDER BY u.created_at DESC LIMIT $' + limIdx + ' OFFSET $' + offIdx,
      ].join("");
      const res = await pool.query<{
        id: string; username: string; email: string; status: string;
        email_verified_at: Date | null; created_at: Date; total: string; roles: string[];
      }>(sql, params);
      const total = res.rows.length > 0 ? Number(res.rows[0].total) : 0;
      return {
        total,
        users: res.rows.map((r) => ({
          id: r.id,
          username: r.username,
          email: r.email,
          status: r.status,
          emailVerified: r.email_verified_at !== null,
          memberSince: r.created_at,
          roles: r.roles,
        })),
      };
    },

    async setUserStatus(actorId: string, userId: string, status: string, reason: string) {
      assertUuid(userId, "userId");
      if (status !== 'active' && status !== 'suspended') {
        throw validationError("status must be active or suspended");
      }
      if (actorId === userId) {
        throw validationError("You cannot change your own account status");
      }
      const target = await getTarget(userId);
      await pool.query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1', [userId, status]);
      if (status === 'suspended') {
        await pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      }
      await writeAudit(pool, { actorId, action: 'admin.user.status_changed', entity: 'user', entityId: userId, meta: { status, reason } });
      return { id: target.id, username: target.username, status };
    },

    async grantRole(actorId: string, userId: string, role: string) {
      assertUuid(userId, "userId");
      if (role !== 'admin' && role !== 'staff') throw validationError('role must be admin or staff');
      const target = await getTarget(userId);
      await pool.query('INSERT INTO platform_roles (user_id, role, granted_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [userId, role, actorId]);
      await writeAudit(pool, { actorId, action: 'admin.role.granted', entity: 'user', entityId: userId, meta: { role } });
      return { id: target.id, username: target.username, role, roles: await rolesOf(userId) };
    },

    async revokeRole(actorId: string, userId: string, role: string) {
      assertUuid(userId, "userId");
      if (role !== 'admin' && role !== 'staff') throw validationError('role must be admin or staff');
      const target = await getTarget(userId);
      if (actorId === userId && role === 'admin') {
        throw validationError("You cannot revoke your own admin role");
      }
      if (role === 'admin') {
        const admins = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM platform_roles WHERE role = 'admin'");
        if (Number(admins.rows[0].n) <= 1) throw conflictError("Cannot revoke the last platform admin");
      }
      await pool.query('DELETE FROM platform_roles WHERE user_id = $1 AND role = $2', [userId, role]);
      await writeAudit(pool, { actorId, action: 'admin.role.revoked', entity: 'user', entityId: userId, meta: { role } });
      return { id: target.id, username: target.username, role, roles: await rolesOf(userId) };
    },

    async getSettings() {
      const res = await pool.query<{ key: string; value: unknown }>('SELECT key, value FROM platform_config');
      const settings: Record<string, unknown> = { ...SETTING_DEFAULTS };
      for (const row of res.rows) {
        if ((SETTING_KEYS as readonly string[]).includes(row.key)) settings[row.key] = row.value;
      }
      return { settings };
    },

    async setSettings(actorId: string, patch: SettingsPatch) {
      const keys = Object.keys(patch) as SettingKey[];
      if (keys.length === 0) throw validationError("No settings provided");
      for (const key of keys) {
        await pool.query('UPDATE platform_config SET value = $2, updated_at = now() WHERE key = $1', [key, patch[key]]);
      }
      await writeAudit(pool, { actorId, action: 'admin.settings.updated', entity: 'platform', entityId: null, meta: { keys } });
      return this.getSettings();
    },

    async setApiKeyTier(actorId: string, keyId: string, tier: string) {
      if (!UUID_RE.test(keyId)) throw validationError("keyId must be a valid uuid");
      if (tier !== 'standard' && tier !== 'elevated' && tier !== 'internal') {
        throw validationError("tier must be standard, elevated or internal");
      }
      const res = await pool.query("UPDATE api_keys SET tier = $2 WHERE id = $1 AND status = 'active' RETURNING id, user_id, name, tier", [keyId, tier]);
      if (res.rows.length === 0) throw notFoundError("API key not found");
      await writeAudit(pool, { actorId, action: 'admin.api_key.tier_changed', entity: 'api_key', entityId: keyId, meta: { tier } });
      return { id: res.rows[0].id, userId: res.rows[0].user_id, name: res.rows[0].name, tier: res.rows[0].tier };
    },

    async listEmails(opts: { status?: string; limit?: number; offset?: number }) {
      const allowed = ['queued', 'sent', 'failed'];
      if (opts.status !== undefined && !allowed.includes(opts.status)) {
        throw validationError("status must be one of: queued, sent, failed");
      }
      const params: unknown[] = [];
      let where = '';
      if (opts.status !== undefined) {
        params.push(opts.status);
        where = 'WHERE status = $' + params.length;
      }
      params.push(clampLimit(opts.limit));
      const limIdx = params.length;
      params.push(clampOffset(opts.offset));
      const offIdx = params.length;
      const res = await pool.query<Record<string, unknown>>('SELECT id, recipient, subject, template, status, transport, error, created_at, sent_at FROM email_messages ' + where + ' ORDER BY created_at DESC LIMIT $' + limIdx + ' OFFSET $' + offIdx, params);
      return {
        emails: res.rows.map((r) => ({
          id: r.id,
          recipient: r.recipient,
          subject: r.subject,
          template: r.template,
          status: r.status,
          transport: r.transport,
          error: r.error,
          createdAt: r.created_at,
          sentAt: r.sent_at,
        })),
      };
    },

    async listAudit(opts: { actorId?: string; entity?: string; limit?: number; offset?: number }) {
      if (opts.actorId !== undefined) assertUuid(opts.actorId, "actorId");
      const conds: string[] = [];
      const params: unknown[] = [];
      if (opts.actorId !== undefined) {
        params.push(opts.actorId);
        conds.push('actor_id = $' + params.length);
      }
      if (opts.entity !== undefined) {
        params.push(opts.entity);
        conds.push('entity = $' + params.length);
      }
      const where = conds.length > 0 ? 'WHERE ' + conds.join(' AND ') : '';
      params.push(clampLimit(opts.limit));
      const limIdx = params.length;
      params.push(clampOffset(opts.offset));
      const offIdx = params.length;
      const res = await pool.query<Record<string, unknown>>('SELECT id, actor_id, action, entity, entity_id, meta, created_at FROM audit_log ' + where + ' ORDER BY created_at DESC LIMIT $' + limIdx + ' OFFSET $' + offIdx, params);
      return {
        events: res.rows.map((r) => ({
          id: r.id,
          actorId: r.actor_id,
          action: r.action,
          entity: r.entity,
          entityId: r.entity_id,
          meta: r.meta,
          createdAt: r.created_at,
        })),
      };
    },

    async listEmailSuppressions(opts: { limit?: number; offset?: number }) {
      const limit = clampLimit(opts.limit);
      const offset = clampOffset(opts.offset);
      const res = await pool.query<{ email: string; reason: string; source: string; created_at: Date }>(
        'SELECT email::text AS email, reason, source, created_at FROM email_suppressions ORDER BY created_at DESC LIMIT $1 OFFSET $2',
        [limit, offset],
      );
      return {
        suppressions: res.rows.map((r) => ({
          email: r.email,
          reason: r.reason,
          source: r.source,
          createdAt: r.created_at,
        })),
      };
    },

    async addEmailSuppression(actorId: string, email: string, reason: string) {
      const normalized = email.trim().toLowerCase();
      if (!normalized || !normalized.includes('@')) throw validationError('Valid email is required');
      await pool.query(
        "INSERT INTO email_suppressions (email, reason, source) VALUES ($1, $2, 'admin') ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, source = 'admin'",
        [normalized, (reason || 'manual').slice(0, 500)],
      );
      await writeAudit(pool, { actorId, action: 'admin.email_suppression.added', entity: 'email', meta: { email: normalized } });
      return { email: normalized, suppressed: true };
    },

    async removeEmailSuppression(actorId: string, email: string) {
      const normalized = email.trim().toLowerCase();
      if (!normalized) throw validationError('Email is required');
      await pool.query('DELETE FROM email_suppressions WHERE email = $1', [normalized]);
      await writeAudit(pool, { actorId, action: 'admin.email_suppression.removed', entity: 'email', meta: { email: normalized } });
      return { email: normalized, suppressed: false };
    },
  };
}

export type AdminService = ReturnType<typeof createAdminService>;
