import type { Migration } from '../migrate.js';

/**
 * Phase 6: server-authoritative voting with an append-only integrity
 * ledger (ADR-003). Scores are maintained incrementally and reconciled
 * by the retention/maintenance jobs (later phase).
 */
export const votingMigration: Migration = {
  id: 5,
  name: 'voting_votes_and_integrity_ledger',
  up: "CREATE TABLE votes (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  target text NOT NULL CHECK (target IN ('post', 'comment')),\n  target_id uuid NOT NULL,\n  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  value smallint NOT NULL CHECK (value IN (-1, 1)),\n  created_at timestamptz NOT NULL DEFAULT now(),\n  updated_at timestamptz NOT NULL DEFAULT now(),\n  UNIQUE (target, target_id, user_id)\n);\nCREATE INDEX idx_votes_target ON votes (target, target_id);\n\nCREATE TABLE vote_events (\n  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,\n  actor_id uuid NOT NULL REFERENCES users(id),\n  target text NOT NULL CHECK (target IN ('post', 'comment')),\n  target_id uuid NOT NULL,\n  action text NOT NULL CHECK (action IN ('cast', 'change', 'retract')),\n  prev_value smallint,\n  new_value smallint,\n  created_at timestamptz NOT NULL DEFAULT now()\n);\nCREATE INDEX idx_vote_events_actor ON vote_events (actor_id, created_at);\nCREATE INDEX idx_vote_events_target ON vote_events (target, target_id);",
};
