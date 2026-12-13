import type { Migration } from '../migrate.js';

/**
 * Phase 8: search foundations. Generated tsvector columns and GIN indexes
 * for posts, comments, communities and users (Postgres full-text search).
 * The columns stay in sync with their source text automatically.
 */
export const searchMigration: Migration = {
  id: 7,
  name: 'search_fulltext_vectors',
  up: "ALTER TABLE posts ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', body), 'B')) STORED;\nCREATE INDEX idx_posts_search ON posts USING GIN (search_vector);\n\nALTER TABLE comments ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', body)) STORED;\nCREATE INDEX idx_comments_search ON comments USING GIN (search_vector);\n\nALTER TABLE communities ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (setweight(to_tsvector('english', name), 'A') || setweight(to_tsvector('english', description), 'B')) STORED;\nCREATE INDEX idx_communities_search ON communities USING GIN (search_vector);\n\nALTER TABLE users ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (to_tsvector('english', username::text)) STORED;\nCREATE INDEX idx_users_search ON users USING GIN (search_vector);",
};
