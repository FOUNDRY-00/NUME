import type { Migration } from '../migrate.js';

/**
 * Phase 22: federation spike (opt-in ActivityPub). Remote actors, per-user
 * actor keys, follow graph in both directions, and a raw inbox journal.
 */
export const federationMigration: Migration = {
  id: 19,
  name: 'federation_actors_follows_inbox',
  up: `
CREATE TABLE IF NOT EXISTS federation_instances (
  domain text PRIMARY KEY,
  software text,
  blocked boolean NOT NULL DEFAULT false,
  first_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS actor_keys (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  public_key_pem text NOT NULL,
  private_key_pem text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz
);

CREATE TABLE IF NOT EXISTS remote_actors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uri text NOT NULL UNIQUE,
  handle text,
  domain text NOT NULL,
  inbox_url text,
  outbox_url text,
  public_key_pem text,
  name text,
  summary text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'blocked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_remote_actors_domain ON remote_actors (domain);

CREATE TABLE IF NOT EXISTS federation_follows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES remote_actors(id) ON DELETE SET NULL,
  actor_uri text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  activity_uri text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fed_follows_user ON federation_follows (user_id, direction);

CREATE TABLE IF NOT EXISTS federation_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  activity_uri text UNIQUE,
  actor_uri text NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  processed boolean NOT NULL DEFAULT false,
  processed_at timestamptz,
  error text,
  received_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform_config (key, value) VALUES
  ('federation_enabled', 'false'::jsonb),
  ('federation_require_signatures', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;
`,
};
