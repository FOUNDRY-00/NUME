/**
 * CRDT collaboration (Phase 25): LWW-register drafts. Clients send
 * {value, replicaId, lamport, timestampMs}; the server merges with the
 * stored register using the deterministic LWW rule and guards the update
 * atomically, so offline/local-first editors converge without coordination.
 */
import {
  forbiddenError,
  mergeRegisters,
  notFoundError,
  validationError,
  type DbPool,
  type LwwRegister,
} from '@nume/core';

const VALUE_MAX = 100_000;
const SCOPE_RE = /^post:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([a-z][a-z0-9_]{0,30})$/;

export interface CollabDraftState extends LwwRegister {
  scope: string;
}

export function createCollabService(pool: DbPool) {
  async function requireAuthor(scope: string, userId: string): Promise<void> {
    const match = SCOPE_RE.exec(scope);
    if (!match) throw validationError('scope must be post:<uuid>:<field>');
    const postId = match[1]!;
    const res = await pool.query<{ author_id: string }>('SELECT author_id FROM posts WHERE id = $1', [postId]);
    const row = res.rows[0];
    if (!row) throw notFoundError('Post not found');
    if (row.author_id !== userId) throw forbiddenError('Only the author can edit this draft');
  }

  return {
    async getDraft(userId: string, scope: string): Promise<CollabDraftState> {
      await requireAuthor(scope, userId);
      const res = await pool.query<{ value: string; lamport: number; replica_id: string; timestamp_ms: string | number }>(
        'SELECT value, lamport, replica_id, timestamp_ms FROM collab_drafts WHERE scope = $1',
        [scope],
      );
      const row = res.rows[0];
      if (!row) return { scope, value: '', lamport: 0, replicaId: '', timestampMs: 0 };
      return {
        scope,
        value: row.value,
        lamport: Number(row.lamport),
        replicaId: row.replica_id,
        timestampMs: Number(row.timestamp_ms),
      };
    },

    async putDraft(
      userId: string,
      scope: string,
      input: { value?: unknown; replicaId?: unknown; lamport?: unknown; timestampMs?: unknown },
    ): Promise<CollabDraftState & { accepted: boolean }> {
      await requireAuthor(scope, userId);
      const value = typeof input.value === 'string' ? input.value : '';
      if (value.length > VALUE_MAX) throw validationError('Draft value must be at most ' + VALUE_MAX + ' characters');
      const replicaId = typeof input.replicaId === 'string' && input.replicaId.length > 0 && input.replicaId.length <= 64 ? input.replicaId : '';
      if (!replicaId) throw validationError('replicaId is required (1-64 characters)');
      const lamport = Number(input.lamport);
      if (!Number.isInteger(lamport) || lamport < 1 || lamport > 2 ** 31) throw validationError('lamport must be a positive integer');
      const timestampMs = input.timestampMs === undefined ? Date.now() : Number(input.timestampMs);
      if (!Number.isFinite(timestampMs) || timestampMs < 0) throw validationError('timestampMs must be a non-negative number');
      const clientReg: LwwRegister = { value, lamport, replicaId, timestampMs };

      const existing = await pool.query<{ value: string; lamport: number; replica_id: string; timestamp_ms: string | number }>(
        'SELECT value, lamport, replica_id, timestamp_ms FROM collab_drafts WHERE scope = $1',
        [scope],
      );
      if (existing.rows.length === 0) {
        const ins = await pool.query(
          'INSERT INTO collab_drafts (scope, value, lamport, replica_id, timestamp_ms, updated_by) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (scope) DO NOTHING',
          [scope, value, lamport, replicaId, Math.round(timestampMs), userId],
        );
        if ((ins.rowCount ?? 0) > 0) {
          return { scope, ...clientReg, accepted: true };
        }
      }
      const currentRow = existing.rows[0] ?? (
        await pool.query<{ value: string; lamport: number; replica_id: string; timestamp_ms: string | number }>(
          'SELECT value, lamport, replica_id, timestamp_ms FROM collab_drafts WHERE scope = $1',
          [scope],
        )
      ).rows[0]!;
      const serverReg: LwwRegister = {
        value: currentRow.value,
        lamport: Number(currentRow.lamport),
        replicaId: currentRow.replica_id,
        timestampMs: Number(currentRow.timestamp_ms),
      };
      const winner = mergeRegisters(serverReg, clientReg);
      const updated = await pool.query(
        'UPDATE collab_drafts SET value = $2, lamport = $3, replica_id = $4, timestamp_ms = $5, updated_by = $6, updated_at = now() ' +
          'WHERE scope = $1 AND (lamport < $3 OR (lamport = $3 AND (timestamp_ms < $5 OR (timestamp_ms = $5 AND replica_id <= $4))))',
        [scope, winner.value, winner.lamport, winner.replicaId, Math.round(winner.timestampMs), userId],
      );
      if ((updated.rowCount ?? 0) === 0) {
        // A concurrent replica won the race; report its state (clients re-merge).
        return { scope, ...serverReg, accepted: false };
      }
      return { scope, ...winner, accepted: winner.replicaId === replicaId && winner.lamport === lamport };
    },
  };
}

export type CollabService = ReturnType<typeof createCollabService>;
