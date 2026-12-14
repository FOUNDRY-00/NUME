import type { Migration } from '../migrate.js';

/**
 * Phase 23: shared key-value store for cross-node cache, rate limiting
 * and future coordination primitives.
 */
export const sharedKvMigration: Migration = {
  id: 20,
  name: 'shared_kv_store',
  up: [
    'CREATE TABLE shared_kv (',
    '  key text PRIMARY KEY,',
    '  value jsonb NOT NULL,',
    '  expires_at timestamptz,',
    '  updated_at timestamptz NOT NULL DEFAULT now()',
    ');',
    'CREATE INDEX idx_shared_kv_expiry ON shared_kv (expires_at) WHERE expires_at IS NOT NULL;',
  ].join('\n'),
};
