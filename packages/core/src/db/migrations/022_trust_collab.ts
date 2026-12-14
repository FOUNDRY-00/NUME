import type { Migration } from '../migrate.js';

/**
 * Phase 25: CRDT collaborative drafts and explainable trust history.
 */
export const trustCollabMigration: Migration = {
  id: 22,
  name: 'collab_drafts_trust_events',
  up: [
    "CREATE TABLE collab_drafts (\n  scope text PRIMARY KEY,\n  value text NOT NULL DEFAULT '',\n  lamport integer NOT NULL DEFAULT 0,\n  replica_id text NOT NULL DEFAULT '',\n  timestamp_ms bigint NOT NULL DEFAULT 0,\n  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,\n  created_at timestamptz NOT NULL DEFAULT now(),\n  updated_at timestamptz NOT NULL DEFAULT now()\n);",
    "CREATE TABLE trust_events (\n  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,\n  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  score integer NOT NULL,\n  band text NOT NULL,\n  changed boolean NOT NULL DEFAULT false,\n  source text NOT NULL DEFAULT 'event',\n  created_at timestamptz NOT NULL DEFAULT now()\n);\nCREATE INDEX idx_trust_events_user ON trust_events (user_id, created_at DESC);",
  ].join('\n'),
};
