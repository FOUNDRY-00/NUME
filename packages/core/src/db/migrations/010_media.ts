import type { Migration } from '../migrate.js';

/**
 * Phase 11: media pipeline — self-hosted media files and post attachments.
 * Bytes live on a server-owned filesystem volume (MEDIA_ROOT); metadata in
 * Postgres. No third-party object storage.
 */
export const mediaMigration: Migration = {
  id: 10,
  name: 'media_files_post_media',
  up: "CREATE TABLE media_files (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  kind text NOT NULL CHECK (kind IN ('image', 'video')),\n  mime text NOT NULL,\n  byte_size bigint NOT NULL CHECK (byte_size > 0),\n  sha256 text NOT NULL,\n  storage_path text NOT NULL UNIQUE,\n  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'deleted')),\n  created_at timestamptz NOT NULL DEFAULT now()\n);\nCREATE INDEX idx_media_owner ON media_files (owner_id, created_at DESC);\nCREATE INDEX idx_media_sha ON media_files (sha256);\n\nCREATE TABLE post_media (\n  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,\n  media_id uuid NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,\n  ordinal smallint NOT NULL DEFAULT 0,\n  PRIMARY KEY (post_id, media_id)\n);\nCREATE INDEX idx_post_media_media ON post_media (media_id);",
};
