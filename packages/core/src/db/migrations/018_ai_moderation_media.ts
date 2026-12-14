import type { Migration } from '../migrate.js';

/**
 * Phase 21: AI moderation + media pipeline completion. Spam verdicts stored
 * on posts/comments, anonymous auto-reports in the moderator queue, media
 * scan state + dimensions + thumbnails, avatar wiring on profiles.
 */
export const aiModerationMediaMigration: Migration = {
  id: 18,
  name: 'ai_moderation_media_pipeline',
  up: [
    'ALTER TABLE posts ADD COLUMN IF NOT EXISTS spam_score real NOT NULL DEFAULT 0;',
    "ALTER TABLE posts ADD COLUMN IF NOT EXISTS spam_reasons jsonb NOT NULL DEFAULT '[]'::jsonb;",
    'ALTER TABLE comments ADD COLUMN IF NOT EXISTS spam_score real NOT NULL DEFAULT 0;',
    "ALTER TABLE comments ADD COLUMN IF NOT EXISTS spam_reasons jsonb NOT NULL DEFAULT '[]'::jsonb;",
    "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'pending';",
    "ALTER TABLE media_files ADD CONSTRAINT ck_media_scan_status CHECK (scan_status IN ('pending', 'clean', 'infected', 'skipped'));",
    "ALTER TABLE media_files ADD COLUMN IF NOT EXISTS scan_detail jsonb NOT NULL DEFAULT '{}'::jsonb;",
    'ALTER TABLE media_files ADD COLUMN IF NOT EXISTS width integer;',
    'ALTER TABLE media_files ADD COLUMN IF NOT EXISTS height integer;',
    'ALTER TABLE media_files ADD COLUMN IF NOT EXISTS thumb_path text;',
    'ALTER TABLE content_reports ALTER COLUMN reporter_id DROP NOT NULL;',
    "ALTER TABLE content_reports ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'user';",
    "ALTER TABLE content_reports ADD CONSTRAINT ck_reports_source CHECK (source IN ('user', 'auto'));",
    "CREATE INDEX IF NOT EXISTS idx_reports_auto ON content_reports (target_type, target_id, status) WHERE source = 'auto';",
    "CREATE INDEX IF NOT EXISTS idx_media_scan_pending ON media_files (created_at) WHERE scan_status = 'pending';",
    "INSERT INTO platform_config (key, value) VALUES",
    "  ('spam_moderation_enabled', 'true'::jsonb),",
    "  ('spam_review_threshold', '0.5'::jsonb),",
    "  ('spam_block_threshold', '0.85'::jsonb),",
    "  ('media_virus_scan_enabled', 'true'::jsonb)",
    'ON CONFLICT (key) DO NOTHING;',
  ].join('\n'),
};
