/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
/**
 * Communities domain service (Phase 4).
 * Creation, membership, roles, permissions, rules, bans, invitations,
 * discovery, and per-community audit logging.
 * Visibility model: public (open join, world-readable), restricted
 * (world-readable, join by invitation), private (members-only content).
 */
import {
  conflictError,
  enqueueOutbox,
  forbiddenError,
  notFoundError,
  validationError,
  writeAudit,
  type DbPool,
} from '@nume/core';
import { generateToken, hashToken } from '../identity/public-api.js';

export type CommunityRole = "owner" | "admin" | "mod" | "member";
export type Visibility = "public" | "restricted" | "private";

const ROLE_RANK: Record<CommunityRole, number> = { owner: 4, admin: 3, mod: 2, member: 1 };
const INVITE_TTL = "interval '7 days'";

function isValidSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{2,29}$/.test(slug);
}

export interface CommunityRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  visibility: Visibility;
  ownerId: string;
  memberCount: number;
  createdAt: Date;
}

export function createCommunitiesService(pool: DbPool) {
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

  async function getCommunityBySlug(slug: string) {
    const res = await pool.query<{
      id: string;
      slug: string;
      name: string;
      description: string;
      visibility: Visibility;
      owner_id: string;
      status: string;
      member_count: string;
      created_at: Date;
    }>(
      "SELECT * FROM communities WHERE slug = $1 AND status = 'active' LIMIT 1",
      [slug],
    );
    return res.rows[0] ?? null;
  }

  async function getMembership(communityId: string, userId: string): Promise<CommunityRole | null> {
    const res = await pool.query<{ role: CommunityRole }>(
      'SELECT role FROM community_members WHERE community_id = $1 AND user_id = $2',
      [communityId, userId],
    );
    return res.rows[0]?.role ?? null;
  }

  async function assertNotBanned(communityId: string, userId: string): Promise<void> {
    const res = await pool.query(
      "SELECT 1 FROM community_bans WHERE community_id = $1 AND user_id = $2 AND (expires_at IS NULL OR expires_at > now())",
      [communityId, userId],
    );
    if (res.rows.length > 0) throw forbiddenError("You are banned from this community");
  }

  async function requireRole(communityId: string, userId: string, minRole: CommunityRole): Promise<CommunityRole> {
    const role = await getMembership(communityId, userId);
    if (!role || ROLE_RANK[role] < ROLE_RANK[minRole]) {
      throw forbiddenError("Insufficient community permissions");
    }
    return role;
  }

  async function logCommunityAction(
    client: TxClient,
    communityId: string,
    actorId: string,
    action: string,
    targetUserId?: string | null,
    meta?: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      'INSERT INTO community_audit_log (community_id, actor_id, action, target_user_id, meta) VALUES ($1, $2, $3, $4, $5)',
      [communityId, actorId, action, targetUserId ?? null, meta ?? {}],
    );
  }

  return {
    async createCommunity(input: {
      slug: string;
      name: string;
      description?: string;
      visibility?: Visibility;
      ownerId: string;
    }): Promise<CommunityRow> {
      const slug = input.slug.trim().toLowerCase();
      const name = input.name.trim();
      const visibility = input.visibility ?? "public";
      if (!isValidSlug(slug)) throw validationError("Slug must be 3-30 chars: lowercase letters, numbers, hyphens");
      if (name.length < 2 || name.length > 60) throw validationError("Name must be 2-60 characters");
      if (input.description && input.description.length > 1000) throw validationError("Description must be at most 1000 characters");
      if (!["public", "restricted", "private"].includes(visibility)) throw validationError("Invalid visibility");
      try {
        return await inTx(async (client) => {
          const inserted = await client.query<{ id: string; created_at: Date }>(
            'INSERT INTO communities (slug, name, description, visibility, owner_id, member_count) VALUES ($1, $2, $3, $4, $5, 1) RETURNING id, created_at',
            [slug, name, input.description ?? "", visibility, input.ownerId],
          );
          const row = inserted.rows[0]!;
          await client.query("INSERT INTO community_members (community_id, user_id, role) VALUES ($1, $2, 'owner')", [row.id, input.ownerId]);
          await enqueueOutbox(client, 'community.created', { communityId: row.id, slug, ownerId: input.ownerId });
          await logCommunityAction(client, row.id, input.ownerId, "community.created");
          return {
            id: row.id,
            slug,
            name,
            description: input.description ?? "",
            visibility,
            ownerId: input.ownerId,
            memberCount: 1,
            createdAt: row.created_at,
          };
        });
      } catch (err) {
        if ((err as { code?: string }).code === "23505") throw conflictError("A community with this slug already exists");
        throw err;
      }
    },

    async listCommunities(query: string | null, limit: number, cursorMemberCount: number | null) {
      const capped = Math.min(Math.max(limit, 1), 50);
      const params: unknown[] = [];
      let where = "status = 'active' AND visibility IN ('public', 'restricted')";
      if (query && query.trim().length > 0) {
        params.push("%" + query.trim().toLowerCase() + "%");
        where += " AND (lower(name) LIKE $" + (params.length) + " OR lower(slug) LIKE $" + (params.length) + " OR lower(description) LIKE $" + (params.length) + ")";
      }
      if (cursorMemberCount !== null) {
        params.push(cursorMemberCount);
        where += " AND member_count < $" + (params.length);
      }
      params.push(capped + 1);
      const res = await pool.query(
        "SELECT id, slug, name, description, visibility, member_count, created_at FROM communities WHERE " + where + " ORDER BY member_count DESC, slug LIMIT $" + (params.length),
        params,
      );
      const rows = res.rows.slice(0, capped).map((r: any) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        description: r.description,
        visibility: r.visibility,
        memberCount: Number(r.member_count),
        createdAt: r.created_at,
      }));
      const nextCursor = res.rows.length > capped ? rows[rows.length - 1]?.memberCount ?? null : null;
      return { communities: rows, nextCursor };
    },

    async getCommunityDetail(slug: string, viewerUserId: string | null) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      let viewerRole: CommunityRole | null = null;
      if (viewerUserId) viewerRole = await getMembership(community.id, viewerUserId);
      if (community.visibility === "private" && !viewerRole) {
        // Do not reveal existence of private communities (threat model T11).
        throw notFoundError("Community not found");
      }
      const rules = await pool.query(
        "SELECT ordinal, title, description FROM community_rules WHERE community_id = $1 ORDER BY ordinal",
        [community.id],
      );
      return {
        id: community.id,
        slug: community.slug,
        name: community.name,
        description: community.description,
        visibility: community.visibility,
        ownerId: community.owner_id,
        memberCount: Number(community.member_count),
        createdAt: community.created_at,
        viewerRole,
        rules: rules.rows,
      };
    },

    async updateCommunity(slug: string, actorId: string, patch: {
      name?: string;
      description?: string;
      settings?: Record<string, unknown>;
    }) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      await requireRole(community.id, actorId, "admin");
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (name.length < 2 || name.length > 60) throw validationError("Name must be 2-60 characters");
      }
      if (patch.description !== undefined && patch.description.length > 1000) {
        throw validationError("Description must be at most 1000 characters");
      }
      const res = await pool.query(
        "UPDATE communities SET " +
          "name = COALESCE($2, name), " +
          "description = COALESCE($3, description), " +
          "settings = COALESCE($4, settings), " +
          "updated_at = now() " +
          "WHERE id = $1 RETURNING name, description, settings",
        [community.id, patch.name ?? null, patch.description ?? null, patch.settings ?? null],
      );
      await inTx(async (client) => {
        await logCommunityAction(client, community.id, actorId, "community.updated", null, { fields: Object.keys(patch) });
      });
      const row = res.rows[0];
      return { name: row?.name, description: row?.description, settings: row?.settings };
    },

    async deleteCommunity(slug: string, actorId: string) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      const role = await getMembership(community.id, actorId);
      if (role !== "owner") throw forbiddenError("Only the community owner can delete a community");
      await inTx(async (client) => {
        await client.query("UPDATE communities SET status = 'archived', updated_at = now() WHERE id = $1", [community.id]);
        await enqueueOutbox(client, "community.archived", { communityId: community.id, slug });
        await logCommunityAction(client, community.id, actorId, "community.archived");
      });
      return { archived: true };
    },

    async joinCommunity(slug: string, userId: string, invitationToken?: string | null) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      const existing = await getMembership(community.id, userId);
      if (existing) throw conflictError("Already a member");
      await assertNotBanned(community.id, userId);
      if (community.visibility !== "public") {
        if (!invitationToken) {
          throw forbiddenError(
            community.visibility === "restricted"
              ? "This community is restricted: joining requires an invitation"
              : "This community is private: joining requires an invitation",
          );
        }
        const invite = await pool.query<{ id: string; role: CommunityRole }>(
          "UPDATE community_invitations SET used_at = now(), used_by = $3 WHERE community_id = $1 AND token_hash = $2 AND used_at IS NULL AND expires_at > now() RETURNING id, role",
          [community.id, hashToken(invitationToken), userId],
        );
        const inviteRow = invite.rows[0];
        if (!inviteRow) throw forbiddenError("Invalid or expired invitation");
        await inTx(async (client) => {
          await client.query("INSERT INTO community_members (community_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [community.id, userId, inviteRow.role]);
          await client.query('UPDATE communities SET member_count = member_count + 1 WHERE id = $1', [community.id]);
          await logCommunityAction(client, community.id, userId, "member.joined", userId, { via: "invitation" });
          await enqueueOutbox(client, 'member.joined', { communityId: community.id, userId });
        });
        return { joined: true, role: inviteRow.role };
      }
      await inTx(async (client) => {
        await client.query("INSERT INTO community_members (community_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING", [community.id, userId]);
        await client.query('UPDATE communities SET member_count = member_count + 1 WHERE id = $1', [community.id]);
        await logCommunityAction(client, community.id, userId, "member.joined", userId, { via: "open" });
        await enqueueOutbox(client, 'member.joined', { communityId: community.id, userId });
      });
      return { joined: true, role: "member" as CommunityRole };
    },

    async leaveCommunity(slug: string, userId: string) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      const role = await getMembership(community.id, userId);
      if (!role) throw notFoundError("Not a member");
      if (role === "owner") throw forbiddenError("Owners must transfer ownership before leaving");
      await inTx(async (client) => {
        await client.query('DELETE FROM community_members WHERE community_id = $1 AND user_id = $2', [community.id, userId]);
        await client.query('UPDATE communities SET member_count = member_count - 1 WHERE id = $1', [community.id]);
        await logCommunityAction(client, community.id, userId, "member.left", userId);
      });
      return { left: true };
    },

    async listMembers(slug: string, viewerUserId: string | null, limit: number) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      if (community.visibility === "private") {
        if (!viewerUserId) throw notFoundError("Community not found");
        await requireRole(community.id, viewerUserId, "member");
      }
      const capped = Math.min(Math.max(limit, 1), 100);
      const res = await pool.query(
        "SELECT m.user_id, u.username, m.role, m.joined_at FROM community_members m JOIN users u ON u.id = m.user_id WHERE m.community_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'mod' THEN 2 ELSE 3 END, m.joined_at LIMIT $2",
        [community.id, capped],
      );
      return res.rows.map((r: any) => ({ userId: r.user_id, username: r.username, role: r.role, joinedAt: r.joined_at }));
    },

    async updateMemberRole(slug: string, actorId: string, targetUserId: string, newRole: CommunityRole) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      if (!["owner", "admin", "mod", "member"].includes(newRole)) throw validationError("Invalid role");
      const actorRole = await requireRole(community.id, actorId, "admin");
      const targetRole = await getMembership(community.id, targetUserId);
      if (!targetRole) throw notFoundError("Target user is not a member");
      if (ROLE_RANK[targetRole] >= ROLE_RANK[actorRole] && actorRole !== "owner") {
        throw forbiddenError("You cannot modify a member at or above your rank");
      }
      await inTx(async (client) => {
        if (newRole === "owner") {
          if (actorRole !== "owner") throw forbiddenError("Only the owner can transfer ownership");
          await client.query("UPDATE community_members SET role = 'admin' WHERE community_id = $1 AND user_id = $2", [community.id, actorId]);
          await client.query('UPDATE communities SET owner_id = $2, updated_at = now() WHERE id = $1', [community.id, targetUserId]);
        }
        await client.query("UPDATE community_members SET role = $3 WHERE community_id = $1 AND user_id = $2", [community.id, targetUserId, newRole]);
        await logCommunityAction(client, community.id, actorId, "member.role_changed", targetUserId, { newRole });
      });
      return { userId: targetUserId, role: newRole };
    },

    async removeMember(slug: string, actorId: string, targetUserId: string) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      const actorRole = await requireRole(community.id, actorId, "mod");
      if (targetUserId === actorId) throw validationError("Use leave instead of removing yourself");
      const targetRole = await getMembership(community.id, targetUserId);
      if (!targetRole) throw notFoundError("Target user is not a member");
      if (targetRole === "owner") throw forbiddenError("The owner cannot be removed");
      if (ROLE_RANK[targetRole] >= ROLE_RANK[actorRole]) {
        throw forbiddenError("You cannot remove a member at or above your rank");
      }
      await inTx(async (client) => {
        await client.query('DELETE FROM community_members WHERE community_id = $1 AND user_id = $2', [community.id, targetUserId]);
        await client.query('UPDATE communities SET member_count = member_count - 1 WHERE id = $1', [community.id]);
        await logCommunityAction(client, community.id, actorId, "member.removed", targetUserId);
      });
      return { removed: true };
    },

    async banMember(slug: string, actorId: string, targetUserId: string, reason: string, expiresAt: Date | null) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      const actorRole = await requireRole(community.id, actorId, "mod");
      if (targetUserId === actorId) throw validationError("You cannot ban yourself");
      const targetRole = await getMembership(community.id, targetUserId);
      if (targetRole === "owner") throw forbiddenError("The owner cannot be banned");
      if (targetRole && ROLE_RANK[targetRole] >= ROLE_RANK[actorRole]) {
        throw forbiddenError("You cannot ban a member at or above your rank");
      }
      await inTx(async (client) => {
        await client.query(
          "INSERT INTO community_bans (community_id, user_id, reason, issued_by, expires_at) VALUES ($1, $2, $3, $4, $5) " +
          "ON CONFLICT (community_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, issued_by = EXCLUDED.issued_by, expires_at = EXCLUDED.expires_at",
          [community.id, targetUserId, reason, actorId, expiresAt],
        );
        await logCommunityAction(client, community.id, actorId, "member.banned", targetUserId, { reason, expiresAt });
        await enqueueOutbox(client, 'member.banned', { communityId: community.id, userId: targetUserId });
      });
      return { banned: true };
    },

    async unbanMember(slug: string, actorId: string, targetUserId: string) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      await requireRole(community.id, actorId, "mod");
      await pool.query("DELETE FROM community_bans WHERE community_id = $1 AND user_id = $2", [community.id, targetUserId]);
      await inTx(async (client) => {
        await logCommunityAction(client, community.id, actorId, "member.unbanned", targetUserId);
      });
      return { unbanned: true };
    },

    async addRule(slug: string, actorId: string, ordinal: number, title: string, description: string) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      await requireRole(community.id, actorId, "admin");
      if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 50) throw validationError("Ordinal must be 1-50");
      if (title.trim().length < 2 || title.length > 120) throw validationError("Rule title must be 2-120 characters");
      if (description.length > 1000) throw validationError("Rule description must be at most 1000 characters");
      try {
        const res = await pool.query(
          "INSERT INTO community_rules (community_id, ordinal, title, description) VALUES ($1, $2, $3, $4) RETURNING id",
          [community.id, ordinal, title.trim(), description],
        );
        await inTx(async (client) => {
          await logCommunityAction(client, community.id, actorId, "rule.added", null, { ordinal, title });
        });
        return { id: res.rows[0]?.id, ordinal, title: title.trim(), description };
      } catch (err) {
        if ((err as { code?: string }).code === "23505") throw conflictError("A rule with this ordinal already exists");
        throw err;
      }
    },

    async createInvitation(slug: string, actorId: string, role: "member" | "mod" | "admin") {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      const actorRole = await requireRole(community.id, actorId, "admin");
      if (role !== "member" && ROLE_RANK[actorRole] < ROLE_RANK[role as CommunityRole]) {
        throw forbiddenError("You cannot create invitations above your rank");
      }
      const token = generateToken();
      await pool.query(
        "INSERT INTO community_invitations (community_id, invited_by, token_hash, role, expires_at) VALUES ($1, $2, $3, $4, now() + " + INVITE_TTL + ")",
        [community.id, actorId, hashToken(token), role],
      );
      await inTx(async (client) => {
        await logCommunityAction(client, community.id, actorId, "invitation.created", null, { role });
      });
      return { invitationToken: token, role };
    },

    async getAuditLog(slug: string, actorId: string, limit: number) {
      const community = await getCommunityBySlug(slug);
      if (!community) throw notFoundError("Community not found");
      await requireRole(community.id, actorId, "admin");
      const capped = Math.min(Math.max(limit, 1), 200);
      const res = await pool.query(
        "SELECT a.action, a.target_user_id, a.meta, a.created_at, u.username AS actor FROM community_audit_log a JOIN users u ON u.id = a.actor_id WHERE a.community_id = $1 ORDER BY a.created_at DESC LIMIT $2",
        [community.id, capped],
      );
      return res.rows;
    },

    // Exported for the content module (Phase 5): posting authorization.
    async canView(communityId: string, userId: string | null): Promise<boolean> {
      const community = await pool.query<{ visibility: Visibility; status: string }>("SELECT visibility, status FROM communities WHERE id = $1", [communityId]);
      const row = community.rows[0];
      if (!row || row.status !== "active") return false;
      if (row.visibility !== "private") return true;
      if (!userId) return false;
      const role = await getMembership(communityId, userId);
      return role !== null;
    },

    async getMembershipRole(communityId: string, userId: string): Promise<CommunityRole | null> {
      return getMembership(communityId, userId);
    },

    async canModerate(communityId: string, userId: string): Promise<boolean> {
      const role = await getMembership(communityId, userId);
      if (!role) return false;
      return ROLE_RANK[role] >= ROLE_RANK.mod;
    },

    async getCommunityIdBySlug(slug: string): Promise<string | null> {
      const res = await pool.query<{ id: string; status: string }>("SELECT id, status FROM communities WHERE slug = $1", [slug]);
      const row = res.rows[0];
      if (!row || row.status !== "active") return null;
      return row.id;
    },
    async getVotingPolicy(communityId: string): Promise<{ allowDownvotes: boolean }> {
      const res = await pool.query<{ settings: Record<string, unknown> }>("SELECT settings FROM communities WHERE id = $1", [communityId]);
      const settings = res.rows[0]?.settings ?? {};
      const voting = (settings["voting"] ?? {}) as { allowDownvotes?: boolean };
      return { allowDownvotes: voting.allowDownvotes !== false };
    },
    async canPost(communityId: string, userId: string): Promise<boolean> {
      const community = await pool.query<{ visibility: Visibility; status: string }>("SELECT visibility, status FROM communities WHERE id = $1", [communityId]);
      const row = community.rows[0];
      if (!row || row.status !== "active") return false;
      const role = await getMembership(communityId, userId);
      if (!role) return false;
      const ban = await pool.query(
        "SELECT 1 FROM community_bans WHERE community_id = $1 AND user_id = $2 AND (expires_at IS NULL OR expires_at > now())",
        [communityId, userId],
      );
      return ban.rows.length === 0;
    },
  };
}

export type CommunitiesService = ReturnType<typeof createCommunitiesService>;
