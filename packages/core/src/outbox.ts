import type { DbPool } from './db/pool.js';

export interface OutboxEvent {
  id: string;
  topic: string;
  payload: unknown;
  createdAt: Date;
}

export type OutboxHandler = (event: OutboxEvent) => Promise<void>;

export type OutboxDispatcher = (pool: DbPool, batchSize?: number) => Promise<number>;

interface OutboxRow {
  id: string;
  topic: string;
  payload: unknown;
  created_at: Date;
}

/** Enqueue a domain event in the SAME transaction as the business write. */
export async function enqueueOutbox(
  client: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  topic: string,
  payload: unknown,
): Promise<void> {
  if (!topic || topic.trim().length === 0) {
    throw new Error('outbox topic must be a non-empty string');
  }
  if (payload === null || typeof payload !== 'object') {
    throw new Error('outbox payload must be a JSON object');
  }
  await client.query('INSERT INTO outbox (topic, payload) VALUES ($1, $2)', [topic, payload]);
}

/**
 * Dispatch pending outbox events. Uses FOR UPDATE SKIP LOCKED so multiple
 * worker processes never handle the same event twice. Unknown topics are
 * marked dispatched to avoid unbounded retry loops.
 */
export function createOutboxDispatcher(handlers: Record<string, OutboxHandler>): OutboxDispatcher {
  return async (pool: DbPool, batchSize = 10): Promise<number> => {
    const claim = await pool.query<OutboxRow>(
      [
        'UPDATE outbox SET dispatched_at = now() WHERE id IN (',
        '  SELECT id FROM outbox WHERE dispatched_at IS NULL ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED',
        ') RETURNING id, topic, payload, created_at',
      ].join(' '),
      [batchSize],
    );
    for (const row of claim.rows) {
      const event: OutboxEvent = { id: row.id, topic: row.topic, payload: row.payload, createdAt: row.created_at };
      const handler = handlers[row.topic];
      if (handler) {
        await handler(event);
      }
    }
    return claim.rows.length;
  };
}
