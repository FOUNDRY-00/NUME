import { describe, expect, it } from 'vitest';
import { buildMimeMessage, createConsoleMailTransport, parseSmtpReply } from '../src/mailer.js';

describe('console mail transport', () => {
  it('logs the rendered message', async () => {
    const lines: string[] = [];
    const transport = createConsoleMailTransport((line) => lines.push(line));
    await transport.send({ to: 'a@example.com', subject: 'Hi', text: 'Body text', html: '<p>Body</p>' });
    expect(transport.name).toBe('console');
    expect(lines[0]).toContain('a@example.com');
    expect(lines[0]).toContain('Body text');
  });
});

describe('MIME message building', () => {
  it('builds a multipart alternative message with headers and terminator', () => {
    const raw = buildMimeMessage('no-reply@nume.local', { to: 'u@example.com', subject: 'S', text: 'T', html: '<b>T</b>' });
    expect(raw).toContain('From: no-reply@nume.local');
    expect(raw).toContain('To: u@example.com');
    expect(raw).toContain('Subject: S');
    expect(raw).toContain('text/plain');
    expect(raw).toContain('text/html');
    expect(raw.endsWith('\r\n.')).toBe(true);
  });

  it('dot-stuffs payload lines that start with a dot', () => {
    const raw = buildMimeMessage('no-reply@nume.local', { to: 'u@example.com', subject: 'S', text: '.hidden\r\nok', html: '<p>.x</p>' });
    expect(raw).toContain('..hidden');
    expect(raw).not.toContain('\r\n.hidden');
  });
});

describe('SMTP reply parsing', () => {
  it('detects complete single-line replies', () => {
    const r = parseSmtpReply('250 OK\r\n');
    expect(r.code).toBe(250);
    expect(r.complete).toBe(true);
  });

  it('waits for the final line of multiline replies', () => {
    expect(parseSmtpReply('250-PIPELINING\r\n').complete).toBe(false);
    expect(parseSmtpReply('250-PIPELINING\r\n250 SIZE 1000\r\n').complete).toBe(true);
    expect(parseSmtpReply('garbage').complete).toBe(false);
  });
});
