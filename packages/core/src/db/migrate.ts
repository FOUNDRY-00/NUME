import type { DbPool } from './pool.js';

export interface Migration {
  /** Monotonic, unique ordinal. Applied in ascending order, exactly once. */
  id: number;
  name: string;
  up: string;
}

/**
 * Forward-only migration runner. Every migration is applied inside a
 * transaction and recorded in schema_migrations.
 */
export async function runMigrations(pool: DbPool, migrations: Migration[]): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const applied = await client.query<{ id: number }>('SELECT id FROM schema_migrations');
    const appliedIds = new Set(applied.rows.map((r) => r.id));

    const sorted = [...migrations].sort((a, b) => a.id - b.id);
    const seen = new Set<number>();
    const appliedNow: string[] = [];
    for (const migration of sorted) {
      if (seen.has(migration.id)) {
        throw new Error('duplicate migration id: ' + String(migration.id));
      }
      seen.add(migration.id);
      if (appliedIds.has(migration.id)) continue;

      await client.query('BEGIN');
      try {
        await client.query(migration.up);
        await client.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [
          migration.id,
          migration.name,
        ]);
        await client.query('COMMIT');
        appliedNow.push(migration.name);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(
          'migration ' + String(migration.id) + ' (' + migration.name + ') failed: ' + String(err),
        );
      }
    }
    return appliedNow;
  } finally {
    client.release();
  }
}
