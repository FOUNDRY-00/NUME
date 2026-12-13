import type { Migration } from '../migrate.js';

/**
 * Phase 14: developer API. API keys with rate tiers and daily
 * per-key usage counters (monetization foundations).
 */
export const developerApiMigration: Migration = {
  id: 13,
  name: 'developer_api_keys_and_usage',
  up: [
    "CREATE TABLE api_keys (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  name text NOT NULL,\n  key_hash text NOT NULL UNIQUE,\n  key_prefix text NOT NULL,\n  tier text NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'elevated', 'internal')),\n  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),\n  last_used_at timestamptz,\n  expires_at timestamptz,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  revoked_at timestamptz\n);\nCREATE INDEX idx_api_keys_user ON api_keys (user_id, created_at DESC);",
    "CREATE TABLE api_key_usage (\n  key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,\n  day date NOT NULL,\n  request_count integer NOT NULL DEFAULT 0,\n  PRIMARY KEY (key_id, day)\n);",
  ].join("\n"),
};
