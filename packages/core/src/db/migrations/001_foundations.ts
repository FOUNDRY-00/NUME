import type { Migration } from '../migrate.js';

/**
 * Phase 2 foundations: outbox, job queue, platform config, feature flags,
 * append-only audit log. Domain tables arrive with their owning phases.
 */
export const foundationMigrations: Migration[] = [
  {
    id: 1,
    name: 'foundations_outbox_jobs_config_flags_audit',
    up: "CREATE TABLE outbox (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  topic text NOT NULL,\n  payload jsonb NOT NULL DEFAULT '{}'::jsonb,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  dispatched_at timestamptz\n);\nCREATE INDEX idx_outbox_pending ON outbox (created_at) WHERE dispatched_at IS NULL;\n\nCREATE TABLE jobs (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  type text NOT NULL,\n  payload jsonb NOT NULL DEFAULT '{}'::jsonb,\n  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed')),\n  attempts integer NOT NULL DEFAULT 0,\n  max_attempts integer NOT NULL DEFAULT 5,\n  run_after timestamptz NOT NULL DEFAULT now(),\n  locked_at timestamptz,\n  locked_by text,\n  last_error text,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  updated_at timestamptz NOT NULL DEFAULT now()\n);\nCREATE INDEX idx_jobs_pending ON jobs (run_after) WHERE status = 'pending';\n\nCREATE TABLE platform_config (\n  key text PRIMARY KEY,\n  value jsonb NOT NULL,\n  updated_at timestamptz NOT NULL DEFAULT now()\n);\n\nCREATE TABLE feature_flags (\n  key text PRIMARY KEY,\n  enabled boolean NOT NULL DEFAULT false,\n  rollout jsonb NOT NULL DEFAULT '{}'::jsonb,\n  updated_at timestamptz NOT NULL DEFAULT now()\n);\n\nCREATE TABLE audit_log (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  actor_id uuid,\n  action text NOT NULL,\n  entity text NOT NULL,\n  entity_id text,\n  ip inet,\n  meta jsonb NOT NULL DEFAULT '{}'::jsonb,\n  created_at timestamptz NOT NULL DEFAULT now()\n);",
  },
];
