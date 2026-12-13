/**
 * Voting domain service (Phase 6, ADR-003).
 * Server-authoritative: clients submit only an intent (-1/0/1); scores and
 * contribution points are computed and stored server-side. Every cast,
 * change, and retraction is recorded in the append-only vote_events ledger.
 */
import {
  conflictError,
  enqueueOutbox,
  forbiddenError,
  notFoundError,
  rateLimitedError,
  validationError,
  writeAudit,
  type DbPool,
} from '@nume/core';
import type { CommunitiesService } from '../communities/public-api.js';

export type VoteTarget = "post" | "comment";
export type VoteValue = -1 | 0 | 1;
const VOTES_PER_MINUTE = 120;

export function parseVoteValue(raw: unknown): VoteValue {
  const n = Number(raw);
  if (n === 1) return 1;
  if (n === -1) return -1;
  if (n === 0) return 0;
  throw validationError("Vote value must be -1, 0 or 1");
}

export interface VotingServiceOptions {
  communities: CommunitiesService;
}

export function createVotingService(pool: DbPool, options: VotingServiceOptions) {
  const { communities } = options;

  interface TargetInfo { communityId: string; authorId: string; status: string; table: "posts" | "comments" }
  async function resolveTarget(target: VoteTarget, targetId: string): Promise<TargetInfo> {
    if (target === "post") {
      const res = await pool.query<{ community_id: string; author_id: string; status: string }>(
        "SELECT community_id, author_id, status FROM posts WHERE id = $1",
        [targetId],
      );
      const row = res.rows[0];
      if (!row) throw notFoundError("Post not found");
      return { communityId: row.community_id, authorId: row.author_id, status: row.status, table: "posts" };
    }
    const res = await pool.query<{ community_id: string; author_id: string; status: string }>(
      "SELECT p.community_id, c.author_id, c.status FROM comments c JOIN posts p ON p.id = c.post_id WHERE c.id = $1",
      [targetId],
    );
    const row = res.rows[0];
    if (!row) throw notFoundError("Comment not found");
    return { communityId: row.community_id, authorId: row.author_id, status: row.status, table: "comments" };
  }

  async function getScore(table: "posts" | "comments", targetId: string): Promise<number> {
    const res = await pool.query<{ score_cached: string }>("SELECT score_cached FROM " + table + " WHERE id = $1", [targetId]);
    return Number(res.rows[0]?.score_cached ?? "0");
  }

  return {
    async castVote(actorId: string, target: VoteTarget, targetId: string, value: VoteValue) {
      const info = await resolveTarget(target, targetId);
      const canView = await communities.canView(info.communityId, actorId);
      if (!canView) throw notFoundError("Not found");
      if (info.status !== "published" && info.status !== "active") {
        throw conflictError("Target is not open for voting");
      }

      // Abuse baseline: per-actor vote-event rate limit.
      const recent = await pool.query<{ n: string }>(
        "SELECT count(*)::text AS n FROM vote_events WHERE actor_id = $1 AND created_at > now() - interval '1 minute'",
        [actorId],
      );
      if (Number(recent.rows[0]?.n ?? "0") >= VOTES_PER_MINUTE) throw rateLimitedError(60);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        try {
          const prevRes = await client.query<{ value: number }>(
            "SELECT value FROM votes WHERE target = $1 AND target_id = $2 AND user_id = $3",
            [target, targetId, actorId],
          );
          const prev = prevRes.rows[0]?.value ?? null;
          let action: "cast" | "change" | "retract";
          let newValue: number | null = value;
          let delta = 0;

          if (value === 0) {
            if (prev === null) {
              await client.query('ROLLBACK');
              const score = await getScore(info.table, targetId);
              return { value: 0, score, unchanged: true };
            }
            await client.query("DELETE FROM votes WHERE target = $1 AND target_id = $2 AND user_id = $3", [target, targetId, actorId]);
            action = "retract";
            newValue = null;
            delta = -prev;
          } else {
            if (value === -1) {
              const policy = await communities.getVotingPolicy(info.communityId);
              if (!policy.allowDownvotes) throw forbiddenError("Downvotes are disabled in this community");
            }
            if (prev === value) {
              await client.query('ROLLBACK');
              const score = await getScore(info.table, targetId);
              return { value, score, unchanged: true };
            }
            await client.query(
              "INSERT INTO votes (target, target_id, user_id, value) VALUES ($1, $2, $3, $4) " +
                "ON CONFLICT (target, target_id, user_id) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
              [target, targetId, actorId, value],
            );
            action = prev === null ? "cast" : "change";
            delta = value - (prev ?? 0);
          }

          await client.query(
            "INSERT INTO vote_events (actor_id, target, target_id, action, prev_value, new_value) VALUES ($1, $2, $3, $4, $5, $6)",
            [actorId, target, targetId, action, prev, newValue],
          );
          await client.query(
            "UPDATE " + info.table + " SET score_cached = score_cached + $2, updated_at = now() WHERE id = $1",
            [targetId, delta],
          );
          // Contribution score: the target author earns/loses the delta.
          await client.query(
            "UPDATE profiles SET contribution_score = contribution_score + $2, updated_at = now() WHERE user_id = $1",
            [info.authorId, delta],
          );
          await enqueueOutbox(client, 'vote.' + action, { actorId, target, targetId, value: newValue, delta, authorId: info.authorId });
          await writeAudit(client, { actorId, action: "vote." + action, entity: target, entityId: targetId });
          await client.query('COMMIT');
          await pool.query(
            "INSERT INTO feed_signals (user_id, community_id, engagement_score) VALUES ($1, $2, 1) " +
              "ON CONFLICT (user_id, community_id) DO UPDATE SET engagement_score = feed_signals.engagement_score + 1, updated_at = now()",
            [actorId, info.communityId],
          );
          const score = await getScore(info.table, targetId);
          return { value: newValue ?? 0, score, unchanged: false };
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      } finally {
        client.release();
      }
    },

    async getMyVote(actorId: string, target: VoteTarget, targetId: string) {
      const info = await resolveTarget(target, targetId);
      const canView = await communities.canView(info.communityId, actorId);
      if (!canView) throw notFoundError("Not found");
      const res = await pool.query<{ value: number }>(
        "SELECT value FROM votes WHERE target = $1 AND target_id = $2 AND user_id = $3",
        [target, targetId, actorId],
      );
      const score = await getScore(info.table, targetId);
      return { value: res.rows[0]?.value ?? 0, score };
    },
  };
}

export type VotingService = ReturnType<typeof createVotingService>;
