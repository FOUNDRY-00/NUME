import type { DbPool } from './db/pool.js';

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  ip?: string | null;
  meta?: Record<string, unknown>;
}

/** Append an audit record. Audit log is append-only by design (ADR-007). */
export async function writeAudit(
  client: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  entry: AuditEntry,
): Promise<void> {
  if (!entry.action || entry.action.trim().length === 0) {
    throw new Error('audit action must be a non-empty string');
  }
  await client.query(
    "INSERT INTO audit_log (actor_id, action, entity, entity_id, ip, meta) VALUES ($1, $2, $3, $4, $5, $6)",
    [entry.actorId ?? null, entry.action, entry.entity, entry.entityId ?? null, entry.ip ?? null, entry.meta ?? {}],
  );
}
