export { createLogger, type Logger, type LogLevel } from './logger.js';
export {
  AppError,
  errorCodes,
  validationError,
  notFoundError,
  forbiddenError,
  unauthenticatedError,
  mfaRequiredError,
  rateLimitedError,
  conflictError,
} from './errors.js';
export { writeAudit, type AuditEntry } from './audit.js';
export { createDbPool, type DbPool } from './db/pool.js';
export { createRateLimiter, type RateLimiter, type RateLimitDecision } from './ratelimit.js';
export { computeTrustScore, type TrustSignals, type TrustBand, type TrustResult } from './trust.js';
export { generateChallenge, meetsDifficulty, verifyProof, DEFAULT_POW_DIFFICULTY, POW_ALGORITHM } from './pow.js';
export {
  embedText,
  tokenizeText,
  toPgVector,
  cosineSimilarity,
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
} from './embeddings.js';
export { runMigrations, type Migration } from './db/migrate.js';
export { allMigrations } from './db/migrations/index.js';
export {
  enqueueOutbox,
  createOutboxDispatcher,
  type OutboxEvent,
  type OutboxHandler,
  type OutboxDispatcher,
} from './outbox.js';
export {
  enqueueJob,
  claimJobs,
  completeJob,
  failJob,
  type Job,
  type JobRecord,
} from './queue.js';
export { createMetrics, type Metrics } from './metrics.js';
export {
  createConsoleMailTransport,
  createSmtpsMailTransport,
  buildMimeMessage,
  parseSmtpReply,
  type MailMessage,
  type MailTransport,
  type SmtpOptions,
} from './mailer.js';
export {
  signWebhookPayload,
  verifyWebhookSignature,
  createWebhookDispatcher,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_MAX_ATTEMPTS,
  type WebhookDeliveryResult,
  type WebhookDeliverFn,
  type WebhookDispatcher,
} from './webhook.js';
export {
  classifySpam,
  SPAM_REVIEW_THRESHOLD,
  SPAM_BLOCK_THRESHOLD,
  type SpamInput,
  type SpamVerdict,
  type SpamAction,
} from './spam.js';
export {
  scanMediaBytes,
  imageDimensions,
  planThumbSize,
  encodePngThumbnail,
  EICAR_TEST_STRING,
  type MediaScanResult,
  type ImageDimensions,
} from './media.js';
export {
  signHttpRequest,
  verifyHttpRequest,
  buildDigest,
  AP_CONTENT_TYPE,
} from './http-signature.js';
export {
  createPgCacheStore,
  createMemoryCacheStore,
  createSharedRateLimiter,
  type CacheStore,
  type SharedRateLimitDecision,
} from './cache.js';
export {
  createCircuitBreaker,
  createResilientPool,
  BreakerOpenError,
  type CircuitBreaker,
  type CircuitBreakerOptions,
  type BreakerState,
} from './circuitbreaker.js';
export { createReadRoutingPool, type ReadRoutingOptions } from './readpool.js';
export { createSecretVault, SEALED_PREFIX, type SecretVault } from './vault.js';
export {
  createOutboxEventListener,
  type OutboxEventListener,
  type OutboxEventListenerOptions,
} from './eventbus.js';
export {
  signHybrid,
  verifyHybrid,
  sha3_256,
  WEBHOOK_HYBRID_HEADER,
  PQ_READY_ALGORITHMS,
  type PqAlgorithm,
  type HybridSignOptions,
  type HybridVerifyOptions,
} from './pqcrypto.js';
export {
  mergeRegisters,
  applyLocal,
  converges,
  ZERO_REGISTER,
  type LwwRegister,
} from './crdt.js';
