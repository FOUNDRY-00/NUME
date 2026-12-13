import { describe, expect, it } from 'vitest';
import { escapeHtml, renderPasswordResetEmail, renderVerificationEmail } from '../src/emails.js';

describe('email templates (Phase 12)', () => {
  it('renders a verification link with the encoded token', () => {
    const mail = renderVerificationEmail({ email: 'u@example.com', token: 'tok en/1', baseUrl: 'https://nume.example' });
    expect(mail.subject).toContain('NUME');
    expect(mail.text).toContain('https://nume.example/verify-email?token=tok%20en%2F1');
    expect(mail.html).toContain('https://nume.example/verify-email?token=tok%20en%2F1');
  });

  it('renders a password reset link', () => {
    const mail = renderPasswordResetEmail({ token: 'abc123', baseUrl: 'https://nume.example' });
    expect(mail.text).toContain('https://nume.example/reset-password?token=abc123');
    expect(mail.html).toContain('https://nume.example/reset-password?token=abc123');
  });

  it('escapes html in user-controlled values', () => {
    expect(escapeHtml('<script>&"')).toBe('&lt;script&gt;&amp;&quot;');
    const mail = renderVerificationEmail({ email: 'a<b>@example.com', token: 't', baseUrl: 'https://x' });
    expect(mail.html).not.toContain('<b>@example.com');
  });
});
