/**
 * Read-replica routing (Phase 23): a pool facade that sends plain reads
 * (SELECT/WITH without locking clauses) to a replica pool and everything
 * else (writes, transactions, locks) to the primary. With no replica
 * configured it behaves exactly like the primary pool.
 */
import type { DbPool } from './db/pool.js';

const READ_RE = /^\s*(select|with)\b/i;
const LOCKING_RE = /\b(for\s+update|for\s+share|skip\s+locked)\b/i;

export interface ReadRoutingOptions {
  primary: DbPool;
  replica?: DbPool | null;
}

export function createReadRoutingPool(options: ReadRoutingOptions): DbPool {
  const { primary, replica } = options;
  const read = replica ?? primary;
  return new Proxy(primary, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (sql: unknown, values?: unknown[]) => {
          const isRead = typeof sql === 'string' && READ_RE.test(sql) && !LOCKING_RE.test(sql);
          return isRead ? (read as DbPool).query(sql as string, values) : (target as DbPool).query(sql as string, values);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as DbPool;
}
