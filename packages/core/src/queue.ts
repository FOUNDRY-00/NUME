import type { DbPool } from './db/pool.js';

export interface Job {
  type: string;
  payload: unknown;
  maxAttempts?: number;
  runAfterSeconds?: number;
}

export interface JobRecord {
  id: string;
  type: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
}

/** Enqueue a background job. */
export async function enqueueJob(
  client: { query: (sql: string, values?: unknown[]) => Promise<unknown> },
  job: Job,
): Promise<string> {
  if (!job.type || job.type.trim().length === 0) {
    throw new Error('job type must be a non-empty string');
  }
  const maxAttempts = job.maxAttempts ?? 5;
  const runAfter = job.runAfterSeconds ?? 0;
  const result = await client.query<{ id: string }>(
    "INSERT INTO jobs (type, payload, max_attempts, run_after) VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING id",
    [job.type, job.payload ?? {}, maxAttempts, runAfter],
  );
  const row = result.rows[0];
  if (!row) throw new Error('job insert returned no id');
  return row.id;
}

/** Atomically claim pending jobs (FOR UPDATE SKIP LOCKED). */
export async function claimJobs(
  pool: DbPool,
  options: { workerId: string; batchSize?: number; types?: string[] },
): Promise<JobRecord[]> {
  const batchSize = options.batchSize ?? 5;
  const typeFilter = options.types && options.types.length > 0 ? options.types : null;
  const result = await pool.query(
    [
      'UPDATE jobs SET status = ' + QUOTE_PROCESSING + ', locked_at = now(), locked_by = $1, attempts = attempts + 1, updated_at = now()',
      'WHERE id IN (',
      '  SELECT id FROM jobs',
      '  WHERE status = ' + QUOTE_PENDING + ' AND run_after <= now()',
      '    AND ($3::text[] IS NULL OR type = ANY($3::text[]))',
      '  ORDER BY created_at',
      '  LIMIT $2',
      '  FOR UPDATE SKIP LOCKED',
      ') RETURNING id, type, payload, attempts, max_attempts',
    ].join(' '),
    [options.workerId, batchSize, typeFilter],
  );
  return result.rows.map((r) => ({
    id: r.id,
    type: r.type,
    payload: r.payload,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
  }));
}

export async function completeJob(pool: DbPool, jobId: string): Promise<void> {
  await pool.query(
    'UPDATE jobs SET status = ' + QUOTE_DONE + ', updated_at = now() WHERE id = $1',
    [jobId],
  );
}

/** Retry with exponential backoff until max_attempts, then mark failed. */
export async function failJob(pool: DbPool, jobId: string, errorMessage: string): Promise<void> {
  await pool.query(
    [
      'UPDATE jobs SET',
      '  status = CASE WHEN attempts >= max_attempts THEN ' + QUOTE_FAILED + ' ELSE ' + QUOTE_PENDING + ' END,',
      '  run_after = CASE WHEN attempts >= max_attempts THEN run_after ELSE now() + make_interval(secs => power(2, attempts)::int * 5) END,',
      '  last_error = $2,',
      '  locked_at = NULL,',
      '  locked_by = NULL,',
      '  updated_at = now()',
      'WHERE id = $1',
    ].join(' '),
    [jobId, errorMessage.slice(0, 2000)],
  );
}

const QUOTE_PENDING = QUOTE_PENDING = "'pending'";
const QUOTE_PROCESSING = "'processing'";
const QUOTE_DONE = "'done'";
const QUOTE_FAILED = "'failed'";
