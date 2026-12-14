/**
 * Webhooks (Phase 20): HMAC-SHA256 signed deliveries with an at-least-once
 * dispatcher, exponential backoff and a delivery journal. The transport is
 * injected so tests can stub it and operators can proxy it.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { signHybrid, WEBHOOK_HYBRID_HEADER } from './pqcrypto.js';
import type { DbPool } from './db/pool.js';

export const WEBHOOK_SIGNATURE_HEADER = 'X-NUME-Signature';
/** Phase 25: hybrid (PQ-ready) signature header, set when a key is configured. */
export const WEBHOOK_HYBRID_HEADER = 'X-NUME-Signature-v2';
export const WEBHOOK_MAX_ATTEMPTS = 5;

/** Stripe-style signature: "t=<unix>,v1=hmac_sha256(<t>.<body>)". */
export function signWebhookPayload(secret: string, body: string, timestampSeconds: number): string {
  const t = String(Math.floor(timestampSeconds));
  const mac = createHmac('sha256', secret).update(t + '.' + body).digest('hex');
  return 't=' + t + ',v1=' + mac;
}

export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  let timestamp = '';
  let signature = '';
  for (const part of String(header).split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === 't') timestamp = value;
    if (key === 'v1') signature = value;
  }
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > toleranceSeconds) return false;
  const expected = createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface WebhookDeliveryResult {
  ok: boolean;
  error?: string;
  status?: number;
}

export type WebhookDeliverFn = (
  url: string,
  headers: Record<string, string>,
  body: string,
) => Promise<WebhookDeliveryResult>;

export interface WebhookDispatcher {
  dispatchDue(limit?: number): Promise<number>;
}

interface DeliveryDetailRow {
  id: string;
  topic: string;
  payload: unknown;
  created_at: Date;
  attempts: number;
  url: string;
  secret: string;
}

/**
 * Claim due deliveries (FOR UPDATE SKIP LOCKED), sign and deliver each one,
 * then journal the result. Failed deliveries back off exponentially
 * (base * 2^(attempt-1) seconds) and terminal-fail after maxAttempts.
 */
export function createWebhookDispatcher(
  pool: DbPool,
  deliver: WebhookDeliverFn,
  opts: { maxAttempts?: number; batchSize?: number; backoffBaseSeconds?: number; hybridPrivateKeyPem?: string } = {},
): WebhookDispatcher {
  const maxAttempts = opts.maxAttempts ?? WEBHOOK_MAX_ATTEMPTS;
  const batchSize = opts.batchSize ?? 10;
  const backoffBase = opts.backoffBaseSeconds ?? 30;

  return {
    async dispatchDue(limit = batchSize): Promise<number> {
      const claim = await pool.query<{ id: string }>(
        "UPDATE webhook_deliveries SET attempts = attempts + 1 WHERE id IN (" +
          ' SELECT d.id FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id' +
          " WHERE d.status IN ('pending', 'failed') AND d.next_attempt_at <= now() AND d.attempts < $1 AND w.active" +
          ' ORDER BY d.created_at LIMIT $2 FOR UPDATE OF d SKIP LOCKED' +
          ') RETURNING id',
        [maxAttempts, limit],
      );
      let delivered = 0;
      for (const row of claim.rows) {
        const det = await pool.query<DeliveryDetailRow>(
          'SELECT d.id, d.topic, d.payload, d.created_at, d.attempts, w.url, w.secret ' +
            'FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id WHERE d.id = $1',
          [row.id],
        );
        const dr = det.rows[0];
        if (!dr) continue;
        const body = JSON.stringify({ id: dr.id, topic: dr.topic, payload: dr.payload, createdAt: dr.created_at });
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'NUME-Webhook/1.0',
          'X-NUME-Topic': dr.topic,
          'X-NUME-Delivery': dr.id,
        };
        headers[WEBHOOK_SIGNATURE_HEADER] = signWebhookPayload(dr.secret, body, Math.floor(Date.now() / 1000));
        if (opts.hybridPrivateKeyPem) {
          headers[WEBHOOK_HYBRID_HEADER] = signHybrid(body, {
            hmacSecret: dr.secret,
            ed25519PrivateKeyPem: opts.hybridPrivateKeyPem,
          });
        }
        let result: WebhookDeliveryResult;
        try {
          result = await deliver(dr.url, headers, body);
        } catch (err) {
          result = { ok: false, error: String(err) };
        }
        if (result.ok) {
          delivered += 1;
          await pool.query(
            "UPDATE webhook_deliveries SET status = 'delivered', delivered_at = now(), last_error = NULL WHERE id = $1",
            [dr.id],
          );
        } else if (dr.attempts >= maxAttempts) {
          await pool.query("UPDATE webhook_deliveries SET status = 'failed', last_error = $2 WHERE id = $1", [
            dr.id,
            result.error ?? 'delivery failed',
          ]);
        } else {
          const delaySeconds = Math.round(backoffBase * Math.pow(2, dr.attempts - 1));
          await pool.query(
            "UPDATE webhook_deliveries SET status = 'failed', last_error = $2, next_attempt_at = now() + ($3 || ' seconds')::interval WHERE id = $1",
            [dr.id, result.error ?? 'delivery failed', String(delaySeconds)],
          );
        }
      }
      return delivered;
    },
  };
}
