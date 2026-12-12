import type { Migration } from '../migrate.js';

/**
 * Phase 3 identity foundations: users, profiles, credentials, sessions,
 * auth tokens (email verification / password reset), login attempts.
 */
const sql = [
  "CREATE EXTENSION IF NOT EXISTS citext;"

  "CREATE TABLE users ("
  "  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"
  "  email citext NOT NULL UNIQUE,"
  "  username citext NOT NULL UNIQUE,"
  "  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),"
  "  email_verified_at timestamptz,"
  "  created_at timestamptz NOT NULL DEFAULT now(),"
  "  updated_at timestamptz NOT NULL DEFAULT now(),"
  "  deleted_at timestamptz"
  ");"

  "CREATE TABLE profiles ("
  "  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,"
  "  display_name text,"
  "  bio text,"
  "  avatar_media_id uuid,"
  "  privacy jsonb NOT NULL DEFAULT '{\"profileVisibility\": \"public\"}'::jsonb,"
  "  contribution_score bigint NOT NULL DEFAULT 0,"
  "  created_at timestamptz NOT NULL DEFAULT now(),"
  "  updated_at timestamptz NOT NULL DEFAULT now()"
  ");"

  "CREATE TABLE credentials ("
  "  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"
  "  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,"
  "  kind text NOT NULL CHECK (kind IN ('password', 'totp')),"
  "  secret text NOT NULL,"
  "  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'revoked')),"
  "  created_at timestamptz NOT NULL DEFAULT now(),"
  "  updated_at timestamptz NOT NULL DEFAULT now(),"
  "  last_used_at timestamptz"
  ");"
  "CREATE INDEX idx_credentials_user ON credentials (user_id, kind);"

  "CREATE TABLE sessions ("
  "  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"
  "  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,"
  "  token_hash text NOT NULL UNIQUE,"
  "  expires_at timestamptz NOT NULL,"
  "  revoked_at timestamptz,"
  "  ip inet,"
  "  user_agent text,"
  "  created_at timestamptz NOT NULL DEFAULT now()"
  ");"
  "CREATE INDEX idx_sessions_user ON sessions (user_id);"

  "CREATE TABLE auth_tokens ("
  "  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),"
  "  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,"
  "  kind text NOT NULL CHECK (kind IN ('email_verify', 'password_reset')),"
  "  token_hash text NOT NULL UNIQUE,"
  "  expires_at timestamptz NOT NULL,"
  "  used_at timestamptz,"
  "  created_at timestamptz NOT NULL DEFAULT now()"
  ");"

  "CREATE TABLE login_attempts ("
  "  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,"
  "  identifier text NOT NULL,"
  "  ip inet,"
  "  success boolean NOT NULL,"
  "  created_at timestamptz NOT NULL DEFAULT now()"
  ");"
  "CREATE INDEX idx_login_attempts_identifier ON login_attempts (identifier, created_at);"

  "ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;"
].join("\n");

export const identityMigration: Migration = {
  id: 2,
  name: 'identity_users_profiles_credentials_sessions_tokens',
  up: sql,
};
