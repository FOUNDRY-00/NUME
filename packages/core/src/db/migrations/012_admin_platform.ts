import type { Migration } from '../migrate.js';

/**
 * Phase 13: platform administration. Global staff roles; runtime
 * platform settings are seeded into the existing platform_config table.
 */
export const adminPlatformMigration: Migration = {
  id: 12,
  name: 'admin_platform_roles_and_settings',
  up: [
    "CREATE TABLE platform_roles (\n  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  role text NOT NULL CHECK (role IN ('admin', 'staff')),\n  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  PRIMARY KEY (user_id, role)\n);\nCREATE INDEX idx_platform_roles_role ON platform_roles (role);",
    "INSERT INTO platform_config (key, value) VALUES ('registration_open', 'true'::jsonb), ('maintenance_message', '""'::jsonb), ('max_upload_mb', '200'::jsonb)\nON CONFLICT (key) DO NOTHING;",
  ].join("\n"),
};
