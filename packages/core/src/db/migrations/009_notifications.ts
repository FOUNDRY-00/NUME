import type { Migration } from '../migrate.js';

/**
 * Phase 10: notifications — per-user notification inbox and preferences.
 * Rows are projected from outbox domain events by the worker.
 */
export const notificationsMigration: Migration = {
  id: 9,
  name: 'notifications_prefs',
  up: "CREATE TABLE notifications (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  type text NOT NULL CHECK (type IN ('mention', 'reply', 'follow', 'moderation_action', 'appeal_decided')),\n  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,\n  post_id uuid REFERENCES posts(id) ON DELETE CASCADE,\n  comment_id uuid REFERENCES comments(id) ON DELETE CASCADE,\n  community_id uuid REFERENCES communities(id) ON DELETE CASCADE,\n  data jsonb NOT NULL DEFAULT '{}'::jsonb,\n  read_at timestamptz,\n  created_at timestamptz NOT NULL DEFAULT now()\n);\nCREATE INDEX idx_notifications_user ON notifications (user_id, created_at DESC);\nCREATE INDEX idx_notifications_unread ON notifications (user_id) WHERE read_at IS NULL;\n\nCREATE TABLE notification_prefs (\n  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,\n  mentions boolean NOT NULL DEFAULT true,\n  replies boolean NOT NULL DEFAULT true,\n  follows boolean NOT NULL DEFAULT true,\n  moderation boolean NOT NULL DEFAULT true,\n  updated_at timestamptz NOT NULL DEFAULT now()\n);",
};
