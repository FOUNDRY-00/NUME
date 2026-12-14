/**
 * Semantic search indexer (Phase 19): consumes post.created/post.updated
 * outbox events and maintains post_embeddings (pgvector). Non-published
 * posts have their embedding removed so removed content leaves the vector
 * index immediately.
 */
import { embedText, toPgVector, EMBEDDING_MODEL, type DbPool, type OutboxEvent, type OutboxHandler } from '@nume/core';

export function createEmbeddingHandlers(pool: DbPool): Record<string, OutboxHandler> {
  async function reindexPost(postId: string): Promise<void> {
    if (!postId) return;
    const res = await pool.query<{ title: string; body: string | null; status: string }>(
      'SELECT title, body, status FROM posts WHERE id = $1',
      [postId],
    );
    const row = res.rows[0];
    if (!row) return;
    if (row.status !== 'published') {
      await pool.query('DELETE FROM post_embeddings WHERE post_id = $1', [postId]);
      return;
    }
    const embedding = embedText(String(row.title) + ' ' + String(row.body ?? ''));
    await pool.query(
      'INSERT INTO post_embeddings (post_id, model, embedding) VALUES ($1, $2, $3::vector) ' +
        'ON CONFLICT (post_id) DO UPDATE SET model = $2, embedding = $3::vector, updated_at = now()',
      [postId, EMBEDDING_MODEL, toPgVector(embedding)],
    );
  }

  return {
    'post.created': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { postId?: string };
      await reindexPost(String(p.postId ?? ''));
    },
    'post.updated': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { postId?: string };
      await reindexPost(String(p.postId ?? ''));
    },
  };
}
