import type { Migration } from '../migrate.js';

/**
 * Phase 19: pgvector semantic search and the recommendation feed.
 * Requires the pgvector extension (CI uses pgvector/pgvector:pg16;
 * self-hosters install the extension per docs/runbook).
 */
export const semanticSearchMigration: Migration = {
  id: 16,
  name: 'semantic_search_and_recommendations',
  up: [
    "CREATE EXTENSION IF NOT EXISTS vector;",
    `CREATE TABLE post_embeddings (
  post_id uuid PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  model text NOT NULL,
  embedding vector(384) NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_post_embeddings_vec ON post_embeddings USING hnsw (embedding vector_cosine_ops);`,
    "INSERT INTO platform_config (key, value) VALUES ('recommendations_enabled', 'true'::jsonb) ON CONFLICT (key) DO NOTHING;",
  ].join("\n"),
};
