import type { Migration } from '../migrate.js';

/**
 * Phase 7: feed engine — hot-reloadable ranking configs, engagement
 * signals, per-user feed preferences, user follows.
 */
export const feedsMigration: Migration = {
  id: 6,
  name: 'feeds_configs_signals_prefs_follows',
  up: "CREATE TABLE feed_configs (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  name text NOT NULL UNIQUE,\n  params jsonb NOT NULL,\n  is_default boolean NOT NULL DEFAULT false,\n  updated_at timestamptz NOT NULL DEFAULT now()\n);\nINSERT INTO feed_configs (name, params, is_default) VALUES ('default', '{\"wVote\": 1, \"wComment\": 2, \"gravity\": 1.5}', true);\n\nCREATE TABLE feed_signals (\n  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  community_id uuid NOT NULL REFERENCES communities(id) ON DELETE CASCADE,\n  engagement_score real NOT NULL DEFAULT 0,\n  updated_at timestamptz NOT NULL DEFAULT now(),\n  PRIMARY KEY (user_id, community_id)\n);\n\nCREATE TABLE feed_prefs (\n  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,\n  default_sort text NOT NULL DEFAULT 'hot' CHECK (default_sort IN ('new', 'top', 'hot')),\n  hide_nsfw boolean NOT NULL DEFAULT true,\n  updated_at timestamptz NOT NULL DEFAULT now()\n);\n\nCREATE TABLE follows (\n  follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  followee_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  PRIMARY KEY (follower_id, followee_id),\n  CHECK (follower_id <> followee_id)\n);\nCREATE INDEX idx_follows_followee ON follows (followee_id);",
};
