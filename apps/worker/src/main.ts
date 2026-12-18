/**
 * NUME background worker.
 * Phase 2: outbox dispatcher and job-queue loops with graceful shutdown.
 * Domain handlers (notifications, search indexing, media) register here in
 * their owning phases.
 */
import {
  claimJobs,
  completeJob,
  createDbPool,
  createLogger,
  createOutboxDispatcher,
  failJob,
  createOutboxEventListener,
  type DbPool,
  type JobRecord,
  type Logger,
  type OutboxHandler,
  createConsoleMailTransport,
  createSmtpsMailTransport,
  createWebhookDispatcher,
} from '@nume/core';
import { createNotificationHandlers } from './notifications.js';
import { createEmailHandlers } from './emails.js';
import { createMaintenanceService } from './maintenance.js';
import { createEmailRescuer, type EmailRescuer } from './emails.js';
import { createEmbeddingHandlers } from './embeddings.js';
import { createWebhookOutboxHandlers, defaultWebhookDeliver } from './webhooks.js';
import { createSpamHandlers } from './spam.js';
import { createTrustHandlers } from './trust.js';
import { createMediaHandlers } from './media.js';

export type JobHandler = (job: JobRecord) => Promise<void>;

export interface WorkerOptions {
  databaseUrl: string;
  pollIntervalMs?: number;
  outboxHandlers?: Record<string, OutboxHandler>;
  jobHandlers?: Record<string, JobHandler>;
  maintenanceIntervalMs?: number;
  emailRescuer?: EmailRescuer;
  webhookDispatcher?: { dispatchDue(limit?: number): Promise<number> };
  logger?: Logger;
}

export class Worker {
  private readonly pool: DbPool;
  private readonly logger: Logger;
  private readonly pollIntervalMs: number;
  private readonly dispatchOutbox: (pool: DbPool, batchSize?: number) => Promise<number>;
  private readonly jobHandlers: Record<string, JobHandler>;
  private readonly maintenanceIntervalMs: number;
  private readonly maintenance: { sweep(): Promise<Record<string, number>> };
  private readonly emailRescuer: EmailRescuer | null;
  private readonly webhookDispatcher: { dispatchDue(limit?: number): Promise<number> } | null;
  private lastSweepMs = 0;
  private lastRescueMs = 0;
  private lastWebhookMs = 0;
  private stopping = false;
  private wakeup: (() => void) | null = null;
  private nudged = false;

  constructor(options: WorkerOptions) {
    this.pool = createDbPool(options.databaseUrl);
    this.logger = options.logger ?? createLogger('info');
    this.pollIntervalMs = options.pollIntervalMs ?? 1000;
    this.dispatchOutbox = createOutboxDispatcher(options.outboxHandlers ?? {});
    this.jobHandlers = options.jobHandlers ?? {};
    this.maintenanceIntervalMs = options.maintenanceIntervalMs ?? 60000;
    this.maintenance = createMaintenanceService(this.pool);
    this.emailRescuer = options.emailRescuer ?? null;
    this.webhookDispatcher = options.webhookDispatcher ?? null;
  }

  async runOnce(): Promise<{ outbox: number; jobs: number }> {
    const outboxCount = await this.dispatchOutbox(this.pool);
    if (outboxCount > 0) {
      this.logger.info('outbox dispatched', { count: outboxCount });
    }

    let processed = 0;
    const jobs = await claimJobs(this.pool, { workerId: 'worker-' + process.pid, batchSize: 5 });
    for (const job of jobs) {
      const handler = this.jobHandlers[job.type];
      if (!handler) {
        await failJob(this.pool, job.id, 'no handler registered for job type: ' + job.type);
        this.logger.warn('job skipped: no handler', { type: job.type, jobId: job.id });
        continue;
      }
      try {
        await handler(job);
        await completeJob(this.pool, job.id);
        processed += 1;
      } catch (err) {
        await failJob(this.pool, job.id, String(err));
        this.logger.error('job failed', { type: job.type, jobId: job.id, err: String(err) });
      }
    }
    return { outbox: outboxCount, jobs: processed };
  }

  /** Phase 24: external nudges (LISTEN/NOTIFY) wake the loop instantly. */
  wake(): void {
    this.nudged = true;
    if (this.wakeup) {
      const w = this.wakeup;
      this.wakeup = null;
      w();
    }
  }

  async run(): Promise<void> {
    this.logger.info('worker started', { pid: process.pid });
    while (!this.stopping) {
      try {
        await this.runOnce();
      } catch (err) {
        this.logger.error('worker loop error', { err: String(err) });
      }
      // Phase 16: rescue queued emails whose backoff has elapsed.
      if (this.emailRescuer && Date.now() - this.lastRescueMs >= 30000) {
        this.lastRescueMs = Date.now();
        try {
          const rescued = await this.emailRescuer.rescueDue();
          if (rescued > 0) this.logger.info('emails rescued', { count: rescued });
        } catch (err) {
          this.logger.error('email rescue failed', { err: String(err) });
        }
      }
      // Phase 20: deliver due webhook events (HMAC-signed, retried).
      if (this.webhookDispatcher && Date.now() - this.lastWebhookMs >= 10000) {
        this.lastWebhookMs = Date.now();
        try {
          const sent = await this.webhookDispatcher.dispatchDue();
          if (sent > 0) this.logger.info('webhooks delivered', { count: sent });
        } catch (err) {
          this.logger.error('webhook dispatch failed', { err: String(err) });
        }
      }
      // Phase 15: periodic retention sweep (bounded deletes).
      if (Date.now() - this.lastSweepMs >= this.maintenanceIntervalMs) {
        this.lastSweepMs = Date.now();
        try {
          const swept = await this.maintenance.sweep();
          const total = Object.values(swept).reduce((acc, n) => acc + n, 0);
          if (total > 0) this.logger.info('maintenance sweep', { ...swept });
        } catch (err) {
          this.logger.error('maintenance sweep failed', { err: String(err) });
        }
      }
      await this.sleep(this.pollIntervalMs);
    }
    this.logger.info('worker stopped');
    await this.pool.end();
  }

  stop(): void {
    this.stopping = true;
    if (this.wakeup) this.wakeup();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.nudged) {
        this.nudged = false;
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        this.wakeup = null;
        this.nudged = false;
        resolve();
      }, ms);
      this.wakeup = () => {
        this.nudged = false;
        clearTimeout(timer);
        resolve();
      };
      void timer;
    });
  }
}

const scriptPath = (process.argv[1] ?? '').replace(/\\/g, '/');
const isDirectRun = scriptPath.endsWith('main.ts') || scriptPath.endsWith('main.js');

if (isDirectRun) {
  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    process.stderr.write('DATABASE_URL is required' + String.fromCharCode(10));
    process.exit(1);
  }
  const logger = createLogger(process.env['LOG_LEVEL'] === 'debug' ? 'debug' : 'info');
  const pool = createDbPool(databaseUrl);
  const emailTransport = process.env['SMTP_HOST']
    ? createSmtpsMailTransport({
        host: process.env['SMTP_HOST'],
        port: Number(process.env['SMTP_PORT'] ?? '465'),
        sender: process.env['MAIL_FROM'] ?? 'no-reply@nume.local',
        user: process.env['SMTP_USER'],
        pass: process.env['SMTP_PASS'],
      })
    : createConsoleMailTransport((line) => logger.info(line));
  const worker = new Worker({
    databaseUrl,
    logger,
    outboxHandlers: {
      ...createNotificationHandlers(pool),
      ...createEmailHandlers(pool, emailTransport),
      ...createEmbeddingHandlers(pool),
      ...createWebhookOutboxHandlers(pool),
      // Phase 21: AI moderation scoring + media scan/thumbnail pipeline.
      ...createSpamHandlers(pool),
      // Phase 25: autonomous, event-driven trust recomputation.
      ...createTrustHandlers(pool),
      ...createMediaHandlers(pool, { mediaRoot: process.env['MEDIA_ROOT'] ?? './data/media' }),
    },
    emailRescuer: createEmailRescuer(pool, emailTransport),
    webhookDispatcher: createWebhookDispatcher(pool, defaultWebhookDeliver(), {
      // Phase 25: attach an Ed25519 (PQ-slot) signature when a key is configured.
      hybridPrivateKeyPem: process.env['WEBHOOK_ED25519_KEY'] || undefined,
    }),
  });
  // Phase 24: near-real-time dispatch — LISTEN/NOTIFY nudges the loop on
  // every outbox insert; the 1s poll stays as the safety net.
  const eventListener = createOutboxEventListener({
    databaseUrl,
    onEvent: () => worker.wake(),
    onError: (err) => logger.error('event listener error', { err: String(err) }),
  });
  void eventListener.start();
  process.on('SIGTERM', () => {
    void eventListener.stop();
    worker.stop();
  });
  process.on('SIGINT', () => {
    void eventListener.stop();
    worker.stop();
  });
  void worker.run();
}
