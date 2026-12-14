/**
 * Moderation (Phase 9): reports, moderator queue, actions, appeals.
 * Community-scoped: authority comes from the communities module role
 * hierarchy; every action is journaled and appealable.
 */
import {
  conflictError,
  enqueueOutbox,
  forbiddenError,
  notFoundError,
  validationError,
  writeAudit,
  type DbPool,
} from "@nume/core";
import type { CommunitiesService } from "../communities/public-api.js";

export type ReportReason = "spam" | "abuse" | "harassment" | "misinformation" | "off_topic" | "other";
export type ReportTargetType = "post" | "comment" | "user";
export type Resolution = "dismiss" | "remove_post" | "remove_comment" | "lock_post" | "ban_user";
export type AppealDecision = "upheld" | "overturned";
export type ReportStatus = "open" | "resolved" | "dismissed";

const DETAILS_MAX = 2000;
const STATEMENT_MAX = 2000;

export const REPORT_REASONS: ReportReason[] = ["spam", "abuse", "harassment", "misinformation", "off_topic", "other"];
export const RESOLUTIONS: Resolution[] = ["dismiss", "remove_post", "remove_comment", "lock_post", "ban_user"];
export const APPEAL_DECISIONS: AppealDecision[] = ["upheld", "overturned"];

export function parseReason(raw: unknown): ReportReason {
  if (typeof raw !== "string" || !REPORT_REASONS.includes(raw as ReportReason)) {
    throw validationError("reason must be one of: " + REPORT_REASONS.join(", "));
  }
  return raw as ReportReason;
}

export function parseTargetType(raw: unknown): ReportTargetType {
  if (typeof raw !== "string" || !["post", "comment", "user"].includes(raw)) {
    throw validationError("targetType must be one of: post, comment, user");
  }
  return raw as ReportTargetType;
}

export function parseResolution(raw: unknown): Resolution {
  if (typeof raw !== "string" || !RESOLUTIONS.includes(raw as Resolution)) {
    throw validationError("resolution must be one of: " + RESOLUTIONS.join(", "));
  }
  return raw as Resolution;
}

export function parseAppealDecision(raw: unknown): AppealDecision {
  if (typeof raw !== "string" || !APPEAL_DECISIONS.includes(raw as AppealDecision)) {
    throw validationError("decision must be one of: upheld, overturned");
  }
  return raw as AppealDecision;
}

export function validateDetails(raw: unknown): string {
  const details = typeof raw === "string" ? raw.trim() : "";
  if (details.length > DETAILS_MAX) throw validationError("details must be at most " + DETAILS_MAX + " characters");
  return details;
}

export function validateStatement(raw: unknown): string {
  const statement = typeof raw === "string" ? raw.trim() : "";
  if (statement.length < 1 || statement.length > STATEMENT_MAX) {
    throw validationError("statement must be 1-" + STATEMENT_MAX + " characters");
  }
  return statement;
}

export interface ModerationServiceOptions {
  communities: CommunitiesService;
}

export function createModerationService(pool: DbPool, options: ModerationServiceOptions) {
  const { communities } = options;

  async function requireModerator(communityId: string, userId: string): Promise<void> {
    const ok = await communities.canModerate(communityId, userId);
    if (!ok) throw forbiddenError("Moderator access required");
  }

  async function getCommunityBySlug(slug: string): Promise<{ id: string }> {
    const res = await pool.query<{ id: string }>(
      "SELECT id FROM communities WHERE slug = $1 AND status = 'active'",
      [slug],
    );
    const row = res.rows[0];
    if (!row) throw notFoundError("Community not found");
    return row;
  }

  return {
    async createReport(
      reporterId: string,
      input: { targetType: unknown; targetId: unknown; communityId?: string | null; reason: unknown; details?: unknown },
    ) {
      const targetType = parseTargetType(input.targetType);
      const reason = parseReason(input.reason);
      const details = validateDetails(input.details);
      if (typeof input.targetId !== "string" || input.targetId.length === 0) {
        throw validationError("targetId is required");
      }
      let communityId = input.communityId ?? null;
      if (targetType === "post") {
        const res = await pool.query<{ community_id: string }>("SELECT community_id FROM posts WHERE id = $1", [input.targetId]);
        const row = res.rows[0];
        if (!row) throw notFoundError("Post not found");
        communityId = row.community_id;
      } else if (targetType === "comment") {
        const res = await pool.query<{ community_id: string }>(
          "SELECT p.community_id FROM comments cm JOIN posts p ON p.id = cm.post_id WHERE cm.id = $1",
          [input.targetId],
        );
        const row = res.rows[0];
        if (!row) throw notFoundError("Comment not found");
        communityId = row.community_id;
      } else if (!communityId) {
        throw validationError("communityId is required to report a user");
      }
      const canSee = await communities.canView(communityId as string, reporterId);
      if (!canSee) throw notFoundError("Target not found");
      const dup = await pool.query(
        "SELECT 1 FROM content_reports WHERE reporter_id = $1 AND target_type = $2 AND target_id = $3 AND status = 'open' LIMIT 1",
        [reporterId, targetType, input.targetId],
      );
      if (dup.rows[0]) throw conflictError("You already have an open report for this content");
      const res = await pool.query<{ id: string }>(
        "INSERT INTO content_reports (community_id, target_type, target_id, reporter_id, reason, details) " +
          "VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [communityId, targetType, input.targetId, reporterId, reason, details],
      );
      const reportId = (res.rows[0] as { id: string }).id;
      await enqueueOutbox(pool, "moderation.report.created", { reportId, communityId, targetType, targetId: input.targetId, reason });
      return { reportId, communityId, targetType, status: "open" as const };
    },

    async listReports(
      slug: string,
      moderatorId: string,
      opts: { status?: ReportStatus | null; limit?: number; offset?: number } = {},
    ) {
      const community = await getCommunityBySlug(slug);
      await requireModerator(community.id, moderatorId);
      const status = opts.status ?? null;
      const res = await pool.query(
        "SELECT r.id, r.target_type, r.target_id, r.reason, r.details, r.status, r.resolution, r.source, r.created_at, r.resolved_at, ru.username::text AS reporter_username " +
          "FROM content_reports r LEFT JOIN users ru ON ru.id = r.reporter_id " +
          "WHERE r.community_id = $1 AND ($2::text IS NULL OR r.status = $2) " +
          "ORDER BY r.created_at DESC LIMIT $3 OFFSET $4",
        [community.id, status, Math.min(Math.max(opts.limit ?? 50, 1), 100), Math.max(opts.offset ?? 0, 0)],
      );
      const reports = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        details: r.details,
        source: r.source ?? 'user',
        status: r.status,
        resolution: r.resolution,
        reporterUsername: r.reporter_username,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      }));
      return { reports };
    },

    async resolveReport(
      moderatorId: string,
      reportId: string,
      input: { resolution: unknown; note?: unknown },
    ) {
      const resolution = parseResolution(input.resolution);
      const note = validateDetails(input.note);
      const res = await pool.query<{ id: string; community_id: string; target_type: string; target_id: string; status: string }>(
        "SELECT id, community_id, target_type, target_id, status FROM content_reports WHERE id = $1",
        [reportId],
      );
      const report = res.rows[0];
      if (!report) throw notFoundError("Report not found");
      if (report.status !== 'open') throw conflictError("Report is not open");
      await requireModerator(report.community_id, moderatorId);

      let actionId: string | null = null;
      if (resolution !== "dismiss") {
        if (resolution === "remove_post") {
          const up = await pool.query("UPDATE posts SET status = 'removed', updated_at = now() WHERE id = $1", [report.target_id]);
          if (up.rowCount === 0) throw notFoundError("Post not found");
        } else if (resolution === "remove_comment") {
          const up = await pool.query("UPDATE comments SET status = 'removed', updated_at = now() WHERE id = $1", [report.target_id]);
          if (up.rowCount === 0) throw notFoundError("Comment not found");
        } else if (resolution === "lock_post") {
          const up = await pool.query("UPDATE posts SET status = 'locked', updated_at = now() WHERE id = $1", [report.target_id]);
          if (up.rowCount === 0) throw notFoundError("Post not found");
        } else if (resolution === "ban_user") {
          await pool.query(
            "INSERT INTO community_bans (community_id, user_id, reason, issued_by) VALUES ($1, $2, $3, $4) " +
              "ON CONFLICT (community_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, issued_by = EXCLUDED.issued_by, created_at = now()",
            [report.community_id, report.target_id, note, moderatorId],
          );
        }
        const ins = await pool.query<{ id: string }>(
          "INSERT INTO moderation_actions (community_id, actor_id, action, target_type, target_id, reason, report_id) " +
            "VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
          [report.community_id, moderatorId, resolution, report.target_type, report.target_id, note, report.id],
        );
        actionId = (ins.rows[0] as { id: string }).id;
        await enqueueOutbox(pool, "moderation.action", { actionId, communityId: report.community_id, action: resolution, targetType: report.target_type, targetId: report.target_id, actorId: moderatorId });
        await writeAudit(pool, { actorId: moderatorId, action: "moderation." + resolution, entity: "moderation_action", entityId: actionId });
      }
      const finalStatus = resolution === "dismiss" ? "dismissed" : "resolved";
      await pool.query(
        "UPDATE content_reports SET status = $2, resolution = $3, resolved_by = $4, resolved_at = now() WHERE id = $1",
        [report.id, finalStatus, resolution, moderatorId],
      );
      return { reportId: report.id, status: finalStatus, actionId };
    },

    async listActions(
      slug: string,
      moderatorId: string,
      opts: { limit?: number; offset?: number } = {},
    ) {
      const community = await getCommunityBySlug(slug);
      await requireModerator(community.id, moderatorId);
      const res = await pool.query(
        "SELECT a.id, a.action, a.target_type, a.target_id, a.reason, a.report_id, a.created_at, au.username::text AS actor_username " +
          "FROM moderation_actions a JOIN users au ON au.id = a.actor_id " +
          "WHERE a.community_id = $1 ORDER BY a.created_at DESC LIMIT $2 OFFSET $3",
        [community.id, Math.min(Math.max(opts.limit ?? 50, 1), 100), Math.max(opts.offset ?? 0, 0)],
      );
      const actions = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        reportId: r.report_id,
        actorUsername: r.actor_username,
        createdAt: r.created_at,
      }));
      return { actions };
    },

    async createAppeal(appellantId: string, input: { actionId: unknown; statement: unknown }) {
      const statement = validateStatement(input.statement);
      if (typeof input.actionId !== "string" || input.actionId.length === 0) {
        throw validationError("actionId is required");
      }
      const res = await pool.query<{ id: string; community_id: string; action: string; target_type: string; target_id: string }>(
        "SELECT id, community_id, action, target_type, target_id FROM moderation_actions WHERE id = $1",
        [input.actionId],
      );
      const action = res.rows[0];
      if (!action) throw notFoundError("Action not found");
      let affectedUserId: string;
      if (action.target_type === "user") {
        affectedUserId = action.target_id;
      } else if (action.target_type === "post") {
        const pr = await pool.query<{ author_id: string }>("SELECT author_id FROM posts WHERE id = $1", [action.target_id]);
        const row = pr.rows[0];
        if (!row) throw notFoundError("Post not found");
        affectedUserId = row.author_id;
      } else {
        const cr = await pool.query<{ author_id: string }>("SELECT author_id FROM comments WHERE id = $1", [action.target_id]);
        const row = cr.rows[0];
        if (!row) throw notFoundError("Comment not found");
        affectedUserId = row.author_id;
      }
      if (appellantId !== affectedUserId) {
        throw forbiddenError("Only the affected user can appeal this action");
      }
      const dup = await pool.query(
        "SELECT 1 FROM moderation_appeals WHERE action_id = $1 AND appellant_id = $2 AND status = 'pending' LIMIT 1",
        [action.id, appellantId],
      );
      if (dup.rows[0]) throw conflictError("You already have a pending appeal for this action");
      const ins = await pool.query<{ id: string }>(
        "INSERT INTO moderation_appeals (action_id, appellant_id, statement) VALUES ($1, $2, $3) RETURNING id",
        [action.id, appellantId, statement],
      );
      const appealId = (ins.rows[0] as { id: string }).id;
      await enqueueOutbox(pool, "moderation.appeal.created", { appealId, actionId: action.id, communityId: action.community_id, appellantId });
      return { appealId, actionId: action.id, status: "pending" as const };
    },

    async listAppeals(
      slug: string,
      moderatorId: string,
      opts: { status?: "pending" | "upheld" | "overturned" | null; limit?: number; offset?: number } = {},
    ) {
      const community = await getCommunityBySlug(slug);
      await requireModerator(community.id, moderatorId);
      const status = opts.status ?? "pending";
      const res = await pool.query(
        "SELECT ap.id, ap.action_id, ap.statement, ap.status, ap.created_at, ap.decided_at, ap.appellant_id, a.action AS action_name, a.target_type, a.target_id " +
          "FROM moderation_appeals ap JOIN moderation_actions a ON a.id = ap.action_id " +
          "WHERE a.community_id = $1 AND ($2::text IS NULL OR ap.status = $2) " +
          "ORDER BY ap.created_at DESC LIMIT $3 OFFSET $4",
        [community.id, status, Math.min(Math.max(opts.limit ?? 50, 1), 100), Math.max(opts.offset ?? 0, 0)],
      );
      const appeals = res.rows.map((r: Record<string, unknown>) => ({
        id: r.id,
        actionId: r.action_id,
        action: r.action_name,
        targetType: r.target_type,
        targetId: r.target_id,
        appellantId: r.appellant_id,
        statement: r.statement,
        status: r.status,
        createdAt: r.created_at,
        decidedAt: r.decided_at,
      }));
      return { appeals };
    },

    async decideAppeal(
      moderatorId: string,
      appealId: string,
      input: { decision: unknown; note?: unknown },
    ) {
      const decision = parseAppealDecision(input.decision);
      const note = validateDetails(input.note);
      const res = await pool.query<{ id: string; action_id: string; status: string; community_id: string; action_name: string; target_type: string; target_id: string }>(
        "SELECT ap.id, ap.action_id, ap.status, a.community_id, a.action AS action_name, a.target_type, a.target_id " +
          "FROM moderation_appeals ap JOIN moderation_actions a ON a.id = ap.action_id WHERE ap.id = $1",
        [appealId],
      );
      const appeal = res.rows[0];
      if (!appeal) throw notFoundError("Appeal not found");
      if (appeal.status !== 'pending') throw conflictError("Appeal is not pending");
      await requireModerator(appeal.community_id, moderatorId);
      if (decision === "overturned") {
        if (appeal.action_name === "ban_user") {
          await pool.query("DELETE FROM community_bans WHERE community_id = $1 AND user_id = $2", [appeal.community_id, appeal.target_id]);
        } else if (appeal.action_name === 'remove_post' || appeal.action_name === 'lock_post') {
          await pool.query("UPDATE posts SET status = 'published', updated_at = now() WHERE id = $1 AND status IN ('removed', 'locked')", [appeal.target_id]);
        } else if (appeal.action_name === 'remove_comment') {
          await pool.query("UPDATE comments SET status = 'active', updated_at = now() WHERE id = $1 AND status = 'removed'", [appeal.target_id]);
        }
      }
      await pool.query(
        "UPDATE moderation_appeals SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1",
        [appeal.id, decision, moderatorId],
      );
      await enqueueOutbox(pool, "moderation.appeal.decided", { appealId: appeal.id, actionId: appeal.action_id, communityId: appeal.community_id, decision, moderatorId });
      await writeAudit(pool, { actorId: moderatorId, action: "moderation.appeal." + decision, entity: "moderation_appeal", entityId: appeal.id });
      return { appealId: appeal.id, status: decision };
    },
  };
}

export type ModerationService = ReturnType<typeof createModerationService>;
