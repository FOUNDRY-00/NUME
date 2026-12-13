/**
 * Email delivery (Phase 12): renders identity outbox events into MIME
 * messages via a MailTransport and journals every attempt in
 * email_messages (queued -> sent/failed).
 */
import type { DbPool, MailTransport, OutboxEvent, OutboxHandler } from '@nume/core';

export function escapeHtml(raw: string): string {
  return raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface EmailTemplate {
  subject: string;
  text: string;
  html: string;
}

export function renderVerificationEmail(input: { email: string; token: string; baseUrl: string }): EmailTemplate {
  const url = input.baseUrl + '/verify-email?token=' + encodeURIComponent(input.token);
  const subject = 'Verify your NUME account';
  const text = 'Welcome to NUME.\n\nConfirm your email address (' + input.email + ') by opening:\n' + url + '\n\nIf you did not sign up, ignore this message.';
  const html = '<p>Welcome to <strong>NUME</strong>.</p><p>Confirm your email address (' + escapeHtml(input.email) + ') by <a href="' + url + '">verifying your account</a>.</p>';
  return { subject, text, html };
}

export function renderPasswordResetEmail(input: { token: string; baseUrl: string }): EmailTemplate {
  const url = input.baseUrl + '/reset-password?token=' + encodeURIComponent(input.token);
  const subject = 'Reset your NUME password';
  const text = 'A password reset was requested for your NUME account.\n\nOpen:\n' + url + '\n\nIf you did not request this, ignore this message.';
  const html = '<p>A password reset was requested for your <strong>NUME</strong> account.</p><p><a href="' + url + '">Choose a new password</a>. If you did not request this, ignore this message.</p>';
  return { subject, text, html };
}

interface DeliverInput {
  recipient: string;
  template: string;
  message: EmailTemplate;
  payload: Record<string, unknown>;
}

async function queueAndSend(pool: DbPool, transport: MailTransport, input: DeliverInput): Promise<string> {
  const ins = await pool.query<{ id: string }>(
    "INSERT INTO email_messages (recipient, subject, template, payload, status) VALUES ($1, $2, $3, $4, 'queued') RETURNING id",
    [input.recipient, input.message.subject, input.template, input.payload],
  );
  const row = ins.rows[0];
  if (!row) throw new Error("email_messages insert failed");
  try {
    await transport.send({ to: input.recipient, subject: input.message.subject, text: input.message.text, html: input.message.html });
    await pool.query("UPDATE email_messages SET status = 'sent', transport = $2, sent_at = now() WHERE id = $1", [row.id, transport.name]);
  } catch (err) {
    await pool.query("UPDATE email_messages SET status = 'failed', transport = $2, error = $3 WHERE id = $1", [row.id, transport.name, String(err)]);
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
