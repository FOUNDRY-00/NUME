/**
 * Email delivery (Phase 12; retry/backoff added Phase 16): renders
 * identity outbox events into MIME messages via a MailTransport and
 * journals every attempt in email_messages. Failed sends are retried
 * with exponential backoff until MAX_ATTEMPTS, then marked failed.
 */
import type { DbPool, MailTransport, OutboxEvent, OutboxHandler } from '@nume/core';

export const MAX_ATTEMPTS = 5;
const BACKOFF_BASE_SECONDS = 30;
const BACKOFF_CAP_SECONDS = 3600;

export function backoffSeconds(attempt: number): number {
  const raw = BACKOFF_BASE_SECONDS * Math.pow(2, Math.max(0, attempt - 1));
  return Math.min(raw, BACKOFF_CAP_SECONDS);
}

export function escapeHtml(raw: string): string {
  return raw.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export interface EmailTemplate {
  subject: string;
  text: string;
  html: string;
}

export function renderVerificationEmail(input: { email: string; token: string; baseUrl: string }): EmailTemplate {
  const url = input.baseUrl + '/verify-email?token=' + encodeURIComponent(input.token);
  const subject = 'Verify your NUME account';
  const text = "Welcome to NUME.\n\nConfirm your email address (" + input.email + ") by opening:\n" + url + "\n\nIf you did not sign up, ignore this message.";
  const html = "<p>Welcome to <strong>NUME</strong>.</p><p>Confirm your email address (" + escapeHtml(input.email) + ") by <a href=\"" + url + "\">verifying your account</a>.</p>";
  return { subject, text, html };
}

export function renderPasswordResetEmail(input: { token: string; baseUrl: string }): EmailTemplate {
  const url = input.baseUrl + '/reset-password?token=' + encodeURIComponent(input.token);
  const subject = 'Reset your NUME password';
  const text = "A password reset was requested for your NUME account.\n\nOpen:\n" + url + "\n\nIf you did not request this, ignore this message.";
  const html = "<p>A password reset was requested for your <strong>NUME</strong> account.</p><p><a href=\"" + url + "\">Choose a new password</a>. If you did not request this, ignore this message.</p>";
  return { subject, text, html };
}

interface DeliverInput {
  recipient: string;
  template: string;
  message: EmailTemplate;
  payload: Record<string, unknown>;
}

export function isPermanentBounceError(err: unknown): boolean {
  const msg = String(err ?? '');
  return /\b55[0-4]\b/.test(msg) || /user unknown|mailbox unavailable|no such user|permanent failure/i.test(msg);
}

async function isRecipientSuppressed(pool: DbPool, email: string): Promise<boolean> {
  try {
    const res = await pool.query<{ email: string }>(
      "SELECT email::text AS email FROM email_suppressions WHERE email = $1 LIMIT 1",
      [email],
    );
    return res.rows.length > 0;
  } catch {
    return false;
  }
}

async function suppressRecipient(pool: DbPool, email: string, reason: string, source: string): Promise<void> {
  try {
    await pool.query(
      "INSERT INTO email_suppressions (email, reason, source) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING",
      [email, reason.slice(0, 500), source],
    );
  } catch {
    // non-fatal if table not yet migrated in isolated unit stubs
  }
}

async function queueAndSend(pool: DbPool, transport: MailTransport, input: DeliverInput): Promise<string> {
  const ins = await pool.query<{ id: string }>(
    "INSERT INTO email_messages (recipient, subject, template, payload, status) VALUES ($1, $2, $3, $4, 'queued') RETURNING id",
    [input.recipient, input.message.subject, input.template, input.payload],
  );
  const row = ins.rows[0];
  if (!row) throw new Error("email_messages insert failed");
  if (await isRecipientSuppressed(pool, input.recipient)) {
    await pool.query(
      "UPDATE email_messages SET status = 'failed', transport = $2, error = 'recipient_suppressed' WHERE id = $1",
      [row.id, transport.name],
    );
    return row.id;
  }
  try {
    await transport.send({ to: input.recipient, subject: input.message.subject, text: input.message.text, html: input.message.html });
    await pool.query("UPDATE email_messages SET status = 'sent', transport = $2, sent_at = now() WHERE id = $1", [row.id, transport.name]);
  } catch (err) {
    if (isPermanentBounceError(err)) {
      await suppressRecipient(pool, input.recipient, String(err), 'smtp');
      await pool.query("UPDATE email_messages SET status = 'failed', transport = $2, error = $3 WHERE id = $1", [row.id, transport.name, String(err)]);
      return row.id;
    }
    // Phase 16: exponential backoff. Keep the message queued for the
    // rescuer until MAX_ATTEMPTS is exhausted, then fail it terminally.
    const bumped = await pool.query<{ attempts: number }>(
      "UPDATE email_messages SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts",
      [row.id],
    );
    const attempt = Number(bumped.rows[0]?.attempts ?? 1);
    if (attempt < MAX_ATTEMPTS) {
      await pool.query(
        "UPDATE email_messages SET status = 'queued', transport = $2, error = $3, next_attempt_at = now() + ($4 || ' seconds')::interval WHERE id = $1",
        [row.id, transport.name, String(err), String(backoffSeconds(attempt))],
      );
    } else {
      await pool.query("UPDATE email_messages SET status = 'failed', transport = $2, error = $3 WHERE id = $1", [row.id, transport.name, String(err)]);
    }
  }
  return row.id;
}

export function createEmailHandlers(
  pool: DbPool,
  transport: MailTransport,
  options: { baseUrl?: string } = {},
): Record<string, OutboxHandler> {
  const baseUrl = options.baseUrl ?? 'https://nume.local';
  return {
    'user.verification_email.requested': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { userId?: string; email?: string; token?: string };
      if (!p.email || !p.token) return;
      await queueAndSend(pool, transport, {
        recipient: p.email,
        template: 'user.verification_email',
        message: renderVerificationEmail({ email: p.email, token: p.token, baseUrl }),
        payload: { userId: p.userId ?? null, token: p.token },
      });
    },

    'user.password_reset.requested': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { userId?: string; token?: string };
      if (!p.userId || !p.token) return;
      const r = await pool.query<{ email: string }>('SELECT email::text AS email FROM users WHERE id = $1', [p.userId]);
      const row = r.rows[0];
      if (!row) return;
      await queueAndSend(pool, transport, {
        recipient: row.email,
        template: 'user.password_reset',
        message: renderPasswordResetEmail({ token: p.token, baseUrl }),
        payload: { userId: p.userId },
      });
    },
  };
}

function renderStored(pool: DbPool, template: string, payload: Record<string, unknown>, baseUrl: string): EmailTemplate | null {
  if (template === 'user.verification_email') {
    const p = payload as { email?: string; token?: string };
    if (!p.email || !p.token) return null;
    return renderVerificationEmail({ email: p.email, token: p.token, baseUrl });
  }
  if (template === 'user.password_reset') {
    const p = payload as { token?: string };
    if (!p.token) return null;
    return renderPasswordResetEmail({ token: p.token, baseUrl });
  }
  return null;
}

export function createEmailRescuer(
  pool: DbPool,
  transport: MailTransport,
  options: { baseUrl?: string; immediate?: boolean } = {},
) {
  const baseUrl = options.baseUrl ?? 'https://nume.local';
  return {
    /** Re-send queued messages whose backoff has elapsed. Returns the sent count. */
    async rescueDue(limit = 20): Promise<number> {
      const due = options.immediate
        ? await pool.query<{ id: string; recipient: string; template: string; payload: Record<string, unknown> }>(
            "SELECT id, recipient, template, payload FROM email_messages WHERE status = 'queued' AND attempts > 0 ORDER BY created_at LIMIT $1",
            [limit],
          )
        : await pool.query<{ id: string; recipient: string; template: string; payload: Record<string, unknown> }>(
            "SELECT id, recipient, template, payload FROM email_messages WHERE status = 'queued' AND attempts > 0 AND (next_attempt_at IS NULL OR next_attempt_at <= now()) ORDER BY next_attempt_at LIMIT $1",
            [limit],
          );
      let sent = 0;
      for (const row of due.rows) {
        const message = renderStored(pool, row.template, row.payload ?? {}, baseUrl);
        if (!message) {
          // Unrenderable stale row: fail it so it never blocks the queue.
          await pool.query("UPDATE email_messages SET status = 'failed', error = 'unrenderable template payload' WHERE id = $1", [row.id]);
          continue;
        }
        const claim = await pool.query<{ id: string }>(
          "UPDATE email_messages SET attempts = attempts + 1 WHERE id = $1 AND status = 'queued' RETURNING id",
          [row.id],
        );
        if (claim.rows.length === 0) continue;
        try {
          await transport.send({ to: row.recipient, subject: message.subject, text: message.text, html: message.html });
          await pool.query("UPDATE email_messages SET status = 'sent', transport = $2, sent_at = now() WHERE id = $1", [row.id, transport.name]);
          sent += 1;
        } catch (err) {
          const attempt = Number(
            (await pool.query<{ attempts: number }>('SELECT attempts FROM email_messages WHERE id = $1', [row.id])).rows[0]?.attempts ?? MAX_ATTEMPTS,
          );
          if (attempt < MAX_ATTEMPTS) {
            await pool.query(
              "UPDATE email_messages SET transport = $2, error = $3, next_attempt_at = now() + ($4 || ' seconds')::interval WHERE id = $1",
              [row.id, transport.name, String(err), String(backoffSeconds(attempt))],
            );
          } else {
            await pool.query("UPDATE email_messages SET status = 'failed', transport = $2, error = $3 WHERE id = $1", [row.id, transport.name, String(err)]);
          }
        }
      }
      return sent;
    },
  };
}

export type EmailRescuer = ReturnType<typeof createEmailRescuer>;
