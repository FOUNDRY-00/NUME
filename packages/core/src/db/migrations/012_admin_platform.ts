import type { Migration } from '../migrate.js';

/**
 * Phase 13: platform administration. Global staff roles; runtime
 * platform settings are seeded into the existing platform_config table.
 */
export const adminPlatformMigration: Migration = {
  id: 12,
  name: 'admin_platform_roles_and_settings',
  up: [
    `CREATE TABLE platform_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin', 'staff')),
  granted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);
CREATE INDEX idx_platform_roles_role ON platform_roles (role);`,
    `INSERT INTO platform_config (key, value) VALUES ('registration_open', 'true'::jsonb), ('maintenance_message', '""'::jsonb), ('max_upload_mb', '200'::jsonb)
ON CONFLICT (key) DO NOTHING;`,
  ].join("\n"),
};
