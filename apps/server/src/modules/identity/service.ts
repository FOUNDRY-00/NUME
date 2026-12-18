/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
/**
 * Identity domain service (Phase 3).
 * Registration, email verification, login with MFA, sessions, password
 * recovery, profiles, account deletion, data export.
 */
import {
  conflictError,
  enqueueOutbox,
  forbiddenError,
  mfaRequiredError,
  notFoundError,
  rateLimitedError,
  unauthenticatedError,
  validationError,
  writeAudit,
  type DbPool,
  verifyProof,
} from '@nume/core';
import { hashPassword, validatePasswordStrength, verifyPassword } from './passwords.js';
import { decryptSecret, deriveKey, encryptSecret } from './secretbox.js';
import { generateToken, hashToken } from './tokens.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp.js';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const EMAIL_VERIFY_TTL = "interval '48 hours'";
const PASSWORD_RESET_TTL = "interval '1 hour'";
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW = "interval '15 minutes'";

export interface SessionUser {
  userId: string;
  username: string;
  email: string;
}

export interface IdentityServiceOptions {
  appSecret: string;
}

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === '23505';
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function isValidUsername(username: string): boolean {
  return /^[a-zA-Z0-9_]{3,20}$/.test(username);
}

export function createIdentityService(pool: DbPool, options: IdentityServiceOptions) {
  const mfaKey = deriveKey(options.appSecret);

  async function assertNotRateLimited(identifier: string): Promise<void> {
    const res = await pool.query<{ n: string }>(
      'SELECT count(*)::text AS n FROM login_attempts WHERE identifier = $1 AND success = false AND created_at > now() - ' + LOGIN_WINDOW,
      [identifier],
    );
    if (Number(res.rows[0]?.n ?? '0') >= LOGIN_MAX_FAILURES) {
      throw rateLimitedError(900);
    }
  }

  async function recordLoginAttempt(identifier: string, ip: string | null, success: boolean): Promise<void> {
    await pool.query('INSERT INTO login_attempts (identifier, ip, success) VALUES ($1, $2, $3)', [identifier, ip, success]);
  }

  async function getUserByIdentifier(identifier: string) {
    const res = await pool.query<{
      id: string;
      username: string;
      email: string;
      status: string;
      email_verified_at: Date | null;
    }>(
      'SELECT id, username, email, status, email_verified_at FROM users WHERE email = $1 OR username = $1 LIMIT 1',
      [identifier],
    );
    return res.rows[0] ?? null;
  }

  async function getPasswordCredential(userId: string): Promise<string | null> {
    const res = await pool.query<{ secret: string }>(
      "SELECT secret FROM credentials WHERE user_id = $1 AND kind = 'password' AND status = 'active' ORDER BY created_at DESC LIMIT 1",
      [userId],
    );
    return res.rows[0]?.secret ?? null;
  }

  async function createSession(userId: string, ip: string | null, userAgent: string | null) {
    const token = generateToken();
    const res = await pool.query<{ expires_at: Date }>(
      'INSERT INTO sessions (user_id, token_hash, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5) RETURNING expires_at',
      [userId, hashToken(token), new Date(Date.now() + SESSION_TTL_MS), ip, userAgent],
    );
    return { sessionToken: token, expiresAt: res.rows[0]?.expires_at ?? null };
  }

  type TxClient = { query<R = any>(sql: string, values?: unknown[]): Promise<{ rows: R[] }> };
  async function inTx<T>(fn: (client: TxClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    await client.query('BEGIN');
    try {
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    async register(input: { email: string; username: string; password: string; ip?: string | null; pow?: { challenge: string; nonce: string } | null }) {
      const email = input.email.trim().toLowerCase();
      const username = input.username.trim();
      if (!isValidEmail(email)) throw validationError('Invalid email address');
      if (!isValidUsername(username)) {
        throw validationError('Username must be 3-20 characters: letters, numbers, underscore');
      }
      const pwProblem = validatePasswordStrength(input.password, email, username);
      if (pwProblem) throw validationError(pwProblem);
      // Phase 13: platform-level registration gate (platform_config).
      const regOpen = await pool.query<{ value: boolean }>(
        "SELECT value FROM platform_config WHERE key = 'registration_open'",
      );
      if (regOpen.rows.length > 0 && regOpen.rows[0].value === false) {
        throw forbiddenError("Registration is currently closed");
      }
      // Phase 18: optional proof-of-work gate for open registration.
      const powRequired = await pool.query<{ value: boolean }>(
        "SELECT value FROM platform_config WHERE key = 'registration_pow_required'",
      );
      if (powRequired.rows.length > 0 && powRequired.rows[0].value === true) {
        const proof = input.pow;
        if (!proof || !verifyProof(proof.challenge, proof.nonce, 4)) {
          throw forbiddenError("A valid proof-of-work is required to register");
        }
        const consumed = await pool.query(
          "UPDATE pow_challenges SET used_at = now() WHERE challenge = $1 AND used_at IS NULL AND expires_at > now() AND difficulty = 4 RETURNING id",
          [proof.challenge],
        );
        if (consumed.rows.length === 0) {
          throw forbiddenError("A valid proof-of-work is required to register");
        }
      }
      const passwordHash = await hashPassword(input.password);
      try {
        return await inTx(async (client) => {
          const inserted = await client.query<{ id: string }>(
            'INSERT INTO users (email, username) VALUES ($1, $2) RETURNING id',
            [email, username],
          );
          const userId = inserted.rows[0]!.id;
          await client.query('INSERT INTO profiles (user_id) VALUES ($1)', [userId]);
          await client.query("INSERT INTO credentials (user_id, kind, secret) VALUES ($1, 'password', $2)", [userId, passwordHash]);
          const verificationToken = generateToken();
          await client.query(
            "INSERT INTO auth_tokens (user_id, kind, token_hash, expires_at) VALUES ($1, 'email_verify', $2, now() + " + EMAIL_VERIFY_TTL + ")",
            [userId, hashToken(verificationToken)],
          );
          await enqueueOutbox(client, 'user.registered', { userId, email, username });
          await writeAudit(client, { actorId: userId, action: 'user.registered', entity: 'user', entityId: userId, ip: input.ip ?? null });
          // Verification email delivery is an outbox concern (self-hosted SMTP
          // lands with notifications). The token is returned so verification is
          // fully functional without an email provider.
          return { userId, email, username, verificationToken };
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw conflictError("Email or username already taken");
        throw err;
      }
    },

    async powStatus() {
      const res = await pool.query<{ value: boolean }>(
        "SELECT value FROM platform_config WHERE key = 'registration_pow_required'",
      );
      return {
        required: res.rows.length > 0 && res.rows[0].value === true,
        algorithm: "sha256",
        difficulty: 4,
      };
    },

    async issuePowChallenge() {
      const challenge = generateToken();
      await pool.query(
        "INSERT INTO pow_challenges (challenge, difficulty, expires_at) VALUES ($1, 4, now() + interval '15 minutes')",
        [challenge],
      );
      return { challenge, difficulty: 4, algorithm: "sha256", expiresInMinutes: 15 };
    },

    async verifyEmail(token: string) {
      return inTx(async (client) => {
        const res = await client.query<{ user_id: string }>(
          "UPDATE auth_tokens SET used_at = now() WHERE kind = 'email_verify' AND used_at IS NULL AND token_hash = $1 AND expires_at > now() RETURNING user_id",
          [hashToken(token)],
        );
        const row = res.rows[0];
        if (!row) throw notFoundError("Invalid or expired verification token");
        await client.query('UPDATE users SET email_verified_at = now(), updated_at = now() WHERE id = $1', [row.user_id]);
        await enqueueOutbox(client, 'user.verified', { userId: row.user_id });
        await writeAudit(client, { actorId: row.user_id, action: 'user.email_verified', entity: 'user', entityId: row.user_id });
        return { userId: row.user_id };
      });
    },

    async resendVerification(userId: string, email: string) {
      const token = generateToken();
      await inTx(async (client) => {
        await client.query(
          "INSERT INTO auth_tokens (user_id, kind, token_hash, expires_at) VALUES ($1, 'email_verify', $2, now() + " + EMAIL_VERIFY_TTL + ")",
          [userId, hashToken(token)],
        );
        await enqueueOutbox(client, 'user.verification_email.requested', { userId, email, token });
      });
      return { sent: true };
    },

    async login(input: {
      identifier: string;
      password: string;
      totpCode?: string | null;
      ip?: string | null;
      userAgent?: string | null;
    }) {
      const identifier = input.identifier.trim().toLowerCase();
      await assertNotRateLimited(identifier);
      const user = await getUserByIdentifier(identifier);
      if (!user) {
        await recordLoginAttempt(identifier, input.ip ?? null, false);
        throw unauthenticatedError('Invalid credentials');
      }
      if (user.status !== 'active') {
        throw forbiddenError('Account is suspended or deleted');
      }
      if (!user.email_verified_at) {
        throw forbiddenError('Email not verified. Check your inbox or request a new verification email.');
      }
      const passwordHash = await getPasswordCredential(user.id);
      if (!passwordHash || !(await verifyPassword(input.password, passwordHash))) {
        await recordLoginAttempt(identifier, input.ip ?? null, false);
        await writeAudit(pool, { actorId: user.id, action: 'user.login_failed', entity: 'user', entityId: user.id, ip: input.ip ?? null });
        throw unauthenticatedError('Invalid credentials');
      }
      const mfa = await pool.query<{ secret: string; status: string }>(
        "SELECT secret, status FROM credentials WHERE user_id = $1 AND kind = 'totp' ORDER BY created_at DESC LIMIT 1",
        [user.id],
      );
      const mfaRow = mfa.rows[0];
      if (mfaRow && mfaRow.status === 'active') {
        if (!input.totpCode) throw mfaRequiredError();
        const secret = decryptSecret(mfaKey, mfaRow.secret);
        if (!verifyTotp(secret, input.totpCode, Date.now())) {
          await recordLoginAttempt(identifier, input.ip ?? null, false);
          throw unauthenticatedError('Invalid MFA code');
        }
      }
      const session = await createSession(user.id, input.ip ?? null, input.userAgent ?? null);
      await pool.query("UPDATE credentials SET last_used_at = now() WHERE user_id = $1 AND kind = 'password'", [user.id]);
      await recordLoginAttempt(identifier, input.ip ?? null, true);
      await writeAudit(pool, { actorId: user.id, action: 'user.login', entity: 'user', entityId: user.id, ip: input.ip ?? null });
      return {
        sessionToken: session.sessionToken,
        expiresAt: session.expiresAt,
        user: { id: user.id, username: user.username, email: user.email },
      };
    },

    async validateSession(token: string): Promise<SessionUser | null> {
      const res = await pool.query<{
        user_id: string;
        username: string;
        email: string;
        status: string;
        revoked_at: Date | null;
        expires_at: Date;
      }>(
        'SELECT s.user_id, u.username, u.email, u.status, s.revoked_at, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 LIMIT 1',
        [hashToken(token)],
      );
      const row = res.rows[0];
      if (!row) return null;
      if (row.revoked_at || row.expires_at.getTime() < Date.now()) return null;
      if (row.status !== 'active') return null;
      return { userId: row.user_id, username: row.username, email: row.email };
    },

    async logout(token: string): Promise<void> {
      await pool.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(token)]);
    },

    async requestPasswordReset(identifier: string) {
      const user = await getUserByIdentifier(identifier.trim().toLowerCase());
      if (user && user.status === "active") {
        const token = generateToken();
        await pool.query(
          "INSERT INTO auth_tokens (user_id, kind, token_hash, expires_at) VALUES ($1, 'password_reset', $2, now() + " + PASSWORD_RESET_TTL + ")",
          [user.id, hashToken(token)],
        );
        await enqueueOutbox(pool, 'user.password_reset.requested', { userId: user.id, token });
      }
      // Always the same response: no account enumeration.
      return { sent: true };
    },

    async confirmPasswordReset(token: string, newPassword: string) {
      const problem = validatePasswordStrength(newPassword, '', '');
      if (problem) throw validationError(problem);
      return inTx(async (client) => {
        const res = await client.query<{ user_id: string }>(
          "UPDATE auth_tokens SET used_at = now() WHERE kind = 'password_reset' AND used_at IS NULL AND token_hash = $1 AND expires_at > now() RETURNING user_id",
          [hashToken(token)],
        );
        const row = res.rows[0];
        if (!row) throw notFoundError("Invalid or expired reset token");
        const passwordHash = await hashPassword(newPassword);
        await client.query(
          "UPDATE credentials SET secret = $2, updated_at = now() WHERE user_id = $1 AND kind = 'password' AND status = 'active'",
          [row.user_id, passwordHash],
        );
        await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [row.user_id]);
        await writeAudit(client, { actorId: row.user_id, action: 'user.password_reset', entity: 'user', entityId: row.user_id });
        return { ok: true };
      });
    },

    async enableMfa(userId: string) {
      const active = await pool.query(
        "SELECT 1 FROM credentials WHERE user_id = $1 AND kind = 'totp' AND status = 'active'",
        [userId],
      );
      if (active.rows.length > 0) throw conflictError('MFA is already enabled');
      const user = await pool.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
      const secret = generateTotpSecret();
      await pool.query("DELETE FROM credentials WHERE user_id = $1 AND kind = 'totp' AND status = 'pending'", [userId]);
      await pool.query("INSERT INTO credentials (user_id, kind, secret, status) VALUES ($1, 'totp', $2, 'pending')", [
        userId,
        encryptSecret(mfaKey, secret),
      ]);
      await writeAudit(pool, { actorId: userId, action: 'user.mfa_enable_started', entity: 'user', entityId: userId });
      return { secret, otpauthUrl: otpauthUrl(secret, user.rows[0]?.email ?? 'user') };
    },

    async activateMfa(userId: string, code: string) {
      const pending = await pool.query<{ secret: string }>(
        "SELECT secret FROM credentials WHERE user_id = $1 AND kind = 'totp' AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
        [userId],
      );
      const row = pending.rows[0];
      if (!row) throw notFoundError('No pending MFA enrollment');
      const secret = decryptSecret(mfaKey, row.secret);
      if (!verifyTotp(secret, code, Date.now())) throw validationError('Invalid MFA code');
      await pool.query("UPDATE credentials SET status = 'active', updated_at = now() WHERE user_id = $1 AND kind = 'totp' AND status = 'pending'", [
        userId,
      ]);
      await writeAudit(pool, { actorId: userId, action: 'user.mfa_enabled', entity: 'user', entityId: userId });
      return { enabled: true };
    },

    async disableMfa(userId: string, password: string) {
      const passwordHash = await getPasswordCredential(userId);
      if (!passwordHash || !(await verifyPassword(password, passwordHash))) {
        throw unauthenticatedError('Password confirmation failed');
      }
      await pool.query("DELETE FROM credentials WHERE user_id = $1 AND kind = 'totp'", [userId]);
      await writeAudit(pool, { actorId: userId, action: 'user.mfa_disabled', entity: 'user', entityId: userId });
      return { enabled: false };
    },

    async followUser(actorId: string, username: string) {
      const target = await pool.query<{ id: string; status: string }>("SELECT id, status FROM users WHERE username = $1", [username]);
      const row = target.rows[0];
      if (!row || row.status !== "active") throw notFoundError("User not found");
      if (row.id === actorId) throw validationError("You cannot follow yourself");
      await pool.query("INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [actorId, row.id]);
      await enqueueOutbox(pool, 'user.followed', { followerId: actorId, followeeId: row.id });
      await writeAudit(pool, { actorId, action: "user.followed", entity: "user", entityId: row.id });
      return { following: true };
    },

    async unfollowUser(actorId: string, username: string) {
      const target = await pool.query<{ id: string }>("SELECT id FROM users WHERE username = $1", [username]);
      const row = target.rows[0];
      if (!row) throw notFoundError("User not found");
      await pool.query("DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2", [actorId, row.id]);
      await writeAudit(pool, { actorId, action: "user.unfollowed", entity: "user", entityId: row.id });
      return { following: false };
    },

    async listFollowing(userId: string, limit = 50) {
      const res = await pool.query<{ username: string }>(
        "SELECT u.username FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id = $1 AND u.status = 'active' ORDER BY f.created_at DESC LIMIT $2",
        [userId, Math.min(Math.max(limit, 1), 100)],
      );
      return { following: res.rows.map((r) => r.username) };
    },
    async me(userId: string) {
      const res = await pool.query<{
        email: string;
        username: string;
        status: string;
        email_verified_at: Date | null;
        created_at: Date;
        display_name: string | null;
        bio: string | null;
        privacy: { profileVisibility?: string } | null;
        avatar_media_id: string | null;
      }>(
        'SELECT u.email, u.username, u.status, u.email_verified_at, u.created_at, p.display_name, p.bio, p.privacy, p.avatar_media_id FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1',
        [userId],
      );
      const row = res.rows[0];
      if (!row) throw notFoundError('User not found');
      return {
        email: row.email,
        username: row.username,
        status: row.status,
        emailVerified: Boolean(row.email_verified_at),
        memberSince: row.created_at,
        profile: {
          displayName: row.display_name,
          bio: row.bio,
          privacy: row.privacy ?? {},
          avatarUrl: row.avatar_media_id ? '/api/v1/users/' + row.username + '/avatar' : null,
        },
      };
    },

    async updateProfile(
      userId: string,
      patch: { displayName?: string | null; bio?: string | null; privacy?: { profileVisibility?: string } },
    ) {
      if (patch.displayName !== undefined && patch.displayName !== null && patch.displayName.length > 50) {
        throw validationError('Display name must be at most 50 characters');
      }
      if (patch.bio !== undefined && patch.bio !== null && patch.bio.length > 500) {
        throw validationError('Bio must be at most 500 characters');
      }
      if (patch.privacy?.profileVisibility !== undefined) {
        const allowed = ['public', 'members', 'private'];
        if (!allowed.includes(patch.privacy.profileVisibility)) {
          throw validationError('profileVisibility must be one of: public, members, private');
        }
      }
      const res = await pool.query<{ display_name: string | null; bio: string | null; privacy: Record<string, unknown> }>(
        'UPDATE profiles SET ' +
          'display_name = COALESCE($2, display_name), ' +
          'bio = COALESCE($3, bio), ' +
          'privacy = COALESCE($4, privacy), ' +
          'updated_at = now() ' +
          'WHERE user_id = $1 ' +
          'RETURNING display_name, bio, privacy',
        [userId, patch.displayName ?? null, patch.bio ?? null, patch.privacy ?? null],
      );
      const row = res.rows[0];
      if (!row) throw notFoundError('Profile not found');
      await writeAudit(pool, { actorId: userId, action: 'profile.updated', entity: 'user', entityId: userId, meta: { fields: Object.keys(patch) } });
      return { displayName: row.display_name, bio: row.bio, privacy: row.privacy };
    },

    async deleteAccount(userId: string, password: string) {
      const passwordHash = await getPasswordCredential(userId);
      if (!passwordHash || !(await verifyPassword(password, passwordHash))) {
        throw unauthenticatedError('Password confirmation failed');
      }
      await inTx(async (client) => {
        await client.query("UPDATE users SET status = 'deleted', deleted_at = now(), updated_at = now() WHERE id = $1", [userId]);
        await client.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
        await enqueueOutbox(client, 'user.deleted', { userId });
        await writeAudit(client, { actorId: userId, action: 'user.deleted', entity: 'user', entityId: userId });
      });
      return { deleted: true };
    },

    async exportData(userId: string) {
      const account = await pool.query<{ email: string; username: string; status: string; created_at: Date }>(
        'SELECT email, username, status, created_at FROM users WHERE id = $1',
        [userId],
      );
      const meRow = account.rows[0];
      if (!meRow) throw notFoundError('User not found');
      const profile = await pool.query<{ display_name: string | null; bio: string | null; privacy: Record<string, unknown> }>(
        'SELECT display_name, bio, privacy FROM profiles WHERE user_id = $1',
        [userId],
      );
      const sessions = await pool.query<{ n: string }>(
        'SELECT count(*)::text AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()',
        [userId],
      );
      return {
        exportedAt: new Date().toISOString(),
        account: { email: meRow.email, username: meRow.username, status: meRow.status, createdAt: meRow.created_at },
        profile: profile.rows[0] ?? null,
        activeSessions: Number(sessions.rows[0]?.n ?? '0'),
      };
    },

    async getPublicProfile(username: string, viewerAuthenticated: boolean) {
      const res = await pool.query<{
        username: string;
        created_at: Date;
        display_name: string | null;
        bio: string | null;
        privacy: { profileVisibility?: string } | null;
        avatar_media_id: string | null;
      }>(
        "SELECT u.username, u.created_at, p.display_name, p.bio, p.privacy, p.avatar_media_id FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.username = $1 AND u.status = 'active' LIMIT 1",
        [username],
      );
      const row = res.rows[0];
      if (!row) throw notFoundError('User not found');
      const visibility = row.privacy?.profileVisibility ?? 'public';
      if (visibility === 'private') throw notFoundError('User not found');
      if (visibility === 'members' && !viewerAuthenticated) {
        throw forbiddenError('This profile is only visible to signed-in members');
      }
      return {
        username: row.username,
        displayName: row.display_name,
        bio: row.bio,
        memberSince: row.created_at,
        avatarUrl: row.avatar_media_id ? '/api/v1/users/' + row.username + '/avatar' : null,
      };
    },
  };
}

export type IdentityService = ReturnType<typeof createIdentityService>;
