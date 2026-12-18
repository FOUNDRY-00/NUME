import type { Migration } from '../migrate.js';

/**
 * Production hardening: email suppression list for permanent bounces/complaints
 * and dead-letter visibility indexes.
 */
export const productionHardeningMigration: Migration = {
  id: 23,
  name: 'production_email_suppressions',
  up: `
CREATE TABLE IF NOT EXISTS email_suppressions (
  email citext PRIMARY KEY,
  reason text NOT NULL DEFAULT 'permanent_bounce',
  source text NOT NULL DEFAULT 'smtp',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_suppressions_created ON email_suppressions (created_at DESC);
`,
};
