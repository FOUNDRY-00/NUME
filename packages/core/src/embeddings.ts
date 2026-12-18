/**
 * Embeddings (Phase 19): a deterministic, dependency-free feature-hashing
 * embedder (model "nume-hash-1"). Text is tokenized, each token is hashed
 * into a fixed 384-dimensional space with a sign trick (three hash seeds
 * per token to reduce collisions), TF-weighted and L2-normalized.
 *
 * Honest trade-off: this is a lexical bag-of-words approximation, not a
 * neural model. It powers semantic blending in search and the recommendation
 * feed today; the API surface (embedText/toPgVector) is the seam where a
 * real embedding provider can be swapped in later without schema changes
 * (the post_embeddings column is vector(384) and model-tagged).
 */

export const EMBEDDING_DIM = 384;
export const EMBEDDING_MODEL = 'nume-hash-1';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'is', 'are', 'was', 'were', 'be',
  'been', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'that', 'this', 'it',
  'its', 'as', 'by', 'from', 'we', 'you', 'i', 'he', 'she', 'they', 'them',
  'his', 'her', 'their', 'our', 'your', 'my', 'not', 'no', 'do', 'does', 'did',
]);

/** Lowercase word tokens, minus stopwords and degenerate lengths. */
export function tokenizeText(text: string): string[] {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter((t) => t.length >= 2 && t.length <= 18 && !STOPWORDS.has(t));
}

function fnv1a(token: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < token.length; i++) {
    h = h ^ token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Embed text into EMBEDDING_DIM dims. Deterministic, language-agnostic,
 * order-insensitive over tokens; an empty/stopword-only string yields the
 * zero vector (which simply never matches in cosine space).
 */
export function embedText(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const counts = new Map<string, number>();
  for (const token of tokenizeText(text)) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  for (const [token, tf] of counts) {
    for (let s = 0; s < 3; s++) {
      const h = fnv1a(token, 2166136261 + s * 0x9e3779b9);
      const idx = h % EMBEDDING_DIM;
      const sign = (h & 1) === 0 ? 1 : -1;
      const cur = vec[idx];
      if (cur !== undefined) {
        vec[idx] = cur + sign * tf;
      }
    }
  }
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < vec.length; i++) {
      const cur = vec[i];
      if (cur !== undefined) {
        vec[i] = cur / norm;
      }
    }
  }
  return vec;
}

/** Format as a pgvector literal, e.g. "[0.100000,-0.200000]". */
export function toPgVector(vec: number[]): string {
  if (vec.length !== EMBEDDING_DIM) {
    throw new Error('expected ' + EMBEDDING_DIM + ' dimensions, got ' + vec.length);
  }
  return '[' + vec.map((v) => v.toFixed(6)).join(',') + ']';
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    na += ai * ai;
    nb += bi * bi;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
