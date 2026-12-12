import pg from 'pg';

export type DbPool = pg.Pool;

export class DatabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseConfigError';
  }
}

export function createDbPool(
  databaseUrl: string | null | undefined,
  options?: { max?: number },
): DbPool {
  if (!databaseUrl) {
    throw new DatabaseConfigError('DATABASE_URL is required');
  }
  return new pg.Pool({
    connectionString: databaseUrl,
    max: options?.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}
