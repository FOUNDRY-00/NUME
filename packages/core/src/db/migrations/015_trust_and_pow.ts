import type { Migration } from '../migrate.js';

/**
 * Phase 18: trust scoring and registration proof-of-work.
 */
export const trustAndPowMigration: Migration = {
  id: 15,
  name: 'trust_scoring_and_pow',
  up: [
    "CREATE TABLE user_trust (\n  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,\n  score integer NOT NULL,\n  band text NOT NULL CHECK (band IN ('trusted', 'standard', 'restricted')),\n  signals jsonb NOT NULL DEFAULT '{}'::jsonb,\n  computed_at timestamptz NOT NULL DEFAULT now()\n);",
    "CREATE TABLE pow_challenges (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  challenge text NOT NULL UNIQUE,\n  difficulty integer NOT NULL DEFAULT 4,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  expires_at timestamptz NOT NULL,\n  used_at timestamptz\n);\nCREATE INDEX idx_pow_challenges_expiry ON pow_challenges (expires_at);",
    "INSERT INTO platform_config (key, value) VALUES ('registration_pow_required', 'false'::jsonb) ON CONFLICT (key) DO NOTHING;",
  ].join("\n"),
};
