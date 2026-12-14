/**
 * Webhook delivery (Phase 20): outbox fan-out into the delivery journal
 * plus the default HTTPS transport used by the worker dispatcher.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import {
  createWebhookDispatcher,
  type DbPool,
  type OutboxEvent,
  type OutboxHandler,
  type WebhookDeliverFn,
} from '@nume/core';

export const WORKER_WEBHOOK_TOPICS = [
  'post.created',
  'post.updated',
  'comment.created',
  'user.followed',
  'moderation.action',
] as const;

/**
 * Default transport: POST the signed JSON body. Only https:// URLs are
 * delivered (http://localhost is tolerated for development), with a hard
 * timeout so one dead endpoint cannot stall the worker loop.
 */
export function defaultWebhookDeliver(timeoutMs = 10000): WebhookDeliverFn {
  return (url, headers, body) =>
    new Promise((resolve) => {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        resolve({ ok: false, error: 'invalid URL' });
        return;
      }
      const isHttps = parsed.protocol === 'https:';
      const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (!isHttps && !isLocalHttp) {
        resolve({ ok: false, error: 'only https:// webhook URLs are allowed' });
        return;
      }
      try {
        const req = (isHttps ? httpsRequest : httpRequest)(
          parsed,
          { method: 'POST', headers, timeout: timeoutMs },
          (res) => {
            const status = res.statusCode ?? 500;
            res.resume();
            res.on('end', () => resolve({ ok: status >= 200 && status < 300, status }));
            res.on('error', () => resolve({ ok: false, error: 'response read error' }));
          },
        );
        req.on('timeout', () => req.destroy(new Error('webhook request timed out')));
        req.on('error', (err) => resolve({ ok: false, error: String(err) }));
        req.end(body);
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
}

/**
 * Fan out outbox domain events into webhook_deliveries rows for every
 * active webhook subscribed to the topic. The dispatcher (core) signs and
 * delivers them with retries; delivery is at-least-once.
 */
export function createWebhookOutboxHandlers(pool: DbPool): Record<string, OutboxHandler> {
  async function fanout(topic: string, payload: unknown): Promise<void> {
    const hooks = await pool.query<{ id: string }>(
      'SELECT id FROM webhooks WHERE active AND $1::text = ANY (topics)',
      [topic],
    );
    for (const hook of hooks.rows) {
      await pool.query('INSERT INTO webhook_deliveries (webhook_id, topic, payload) VALUES ($1, $2, $3)', [
        hook.id,
        topic,
        (payload ?? {}) as object,
      ]);
    }
  }
  const handlers: Record<string, OutboxHandler> = {};
  for (const topic of WORKER_WEBHOOK_TOPICS) {
    handlers[topic] = async (event: OutboxEvent) => {
      await fanout(event.topic, event.payload);
    };
  }
  return handlers;
}

export { createWebhookDispatcher };
