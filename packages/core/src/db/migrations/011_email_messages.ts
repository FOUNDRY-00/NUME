import type { Migration } from '../migrate.js';

/**
 * Phase 12: email delivery journal. Every outbound message is recorded
 * here with its transport and delivery status.
 */
export const emailMigration: Migration = {
  id: 11,
  name: 'email_messages',
  up: "CREATE TABLE email_messages (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  recipient text NOT NULL,\n  subject text NOT NULL,\n  template text NOT NULL,\n  payload jsonb NOT NULL DEFAULT '{}'::jsonb,\n  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),\n  transport text,\n  error text,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  sent_at timestamptz\n);\nCREATE INDEX idx_email_messages_status ON email_messages (status, created_at);\nCREATE INDEX idx_email_messages_recipient ON email_messages (recipient, created_at DESC);",
};
