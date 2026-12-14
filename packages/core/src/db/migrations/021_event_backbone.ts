import type { Migration } from '../migrate.js';

/**
 * Phase 24: real-time event backbone (LISTEN/NOTIFY trigger on the outbox)
 * and federation content mirroring (remote_objects).
 */
export const eventBackboneMigration: Migration = {
  id: 21,
  name: 'event_backbone_remote_objects',
  up: [
    'CREATE TABLE remote_objects (',
    '  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),',
    '  uri text NOT NULL UNIQUE,',
    '  actor_uri text NOT NULL,',
    '  content_text text NOT NULL DEFAULT \'\',',
    '  content_raw jsonb,',
    '  published_at timestamptz NOT NULL DEFAULT now(),',
    '  created_at timestamptz NOT NULL DEFAULT now()',
    ');',
    'CREATE INDEX idx_remote_objects_actor ON remote_objects (actor_uri, published_at DESC);',
    'CREATE OR REPLACE FUNCTION notify_outbox_event() RETURNS trigger AS $$',
    'BEGIN',
    '  PERFORM pg_notify(\'nume_events\', NEW.id::text);',
    '  RETURN NEW;',
    'END;',
    '$$ LANGUAGE plpgsql;',
    'DROP TRIGGER IF EXISTS trg_outbox_notify ON outbox;',
    'CREATE TRIGGER trg_outbox_notify AFTER INSERT ON outbox',
    'FOR EACH ROW EXECUTE FUNCTION notify_outbox_event();',
  ].join('\n'),
};
