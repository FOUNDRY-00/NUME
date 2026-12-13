import type { Migration } from '../migrate.js';

/**
 * Phase 16: reliability. Email retry bookkeeping: attempt counter and
 * next-attempt scheduling for exponential backoff.
 */
export const emailRetryMigration: Migration = {
  id: 14,
  name: 'email_retry_backoff',
  up: [
    "ALTER TABLE email_messages ADD COLUMN attempts integer NOT NULL DEFAULT 0;",
    "ALTER TABLE email_messages ADD COLUMN next_attempt_at timestamptz;",
    "CREATE INDEX idx_email_messages_due ON email_messages (next_attempt_at) WHERE status = 'queued';",
  ].join("\n"),
};
