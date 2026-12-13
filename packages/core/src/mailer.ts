/**
 * Mail transport abstraction (Phase 12). Console transport for development
 * and tests; a dependency-free SMTPS (implicit TLS) client for self-hosted
 * relays. No third-party mail libraries.
 */
import { connect as tlsConnect, type TLSSocket } from 'node:tls';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailTransport {
  name: string;
  send(message: MailMessage): Promise<void>;
}

export function createConsoleMailTransport(log: (line: string) => void): MailTransport {
  return {
    name: 'console',
    async send(message: MailMessage) {
      log('MAIL to=' + message.to + ' subject=' + JSON.stringify(message.subject) + '\n' + message.text);
    },
  };
}

export function parseSmtpReply(chunk: string): { code: number; complete: boolean } {
  const lines = chunk.split(/\r?\n/).filter((l) => l.length > 0);
  const last = lines[lines.length - 1] ?? '';
  const m = last.match(/^(\d{3})([ -])/);
  if (!m || !m[1] || !m[2]) return { code: 0, complete: false };
  return { code: Number(m[1]), complete: m[2] === " " };
}

export function buildMimeMessage(from: string, message: MailMessage): string {
  const boundary = '=_nume_alt_';
  const head = [
    'From: ' + from,
    'To: ' + message.to,
    'Subject: ' + message.subject,
    'MIME-Version: 1.0',
    "Content-Type: multipart/alternative; boundary=\"" + boundary + "\"",
    '',
    'This is a multipart message in MIME format.',
    '',
  ].join('\r\n');
  const part = (type: string, body: string): string => {
    return ['--' + boundary, 'Content-Type: ' + type + '; charset=utf-8', 'Content-Transfer-Encoding: 8bit', '', body, ''].join('\r\n');
  };
  const body = part('text/plain', message.text) + part('text/html', message.html) + '--' + boundary + '--';
  const stuffed = (head + '\r\n' + body).replace(/(^|\r\n)\./g, '$1..');
  return stuffed + '\r\n.';
}

function readReply(socket: TLSSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (d: Buffer): void => {
      buf += d.toString('utf8');
      const lines = buf.split('\r\n');
      for (const line of lines) {
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve(buf);
          return;
        }
      }
    };
    const onError = (e: Error): void => {
      cleanup();
      reject(e);
    };
    const cleanup = (): void => {
      socket.off('data', onData);
      socket.off('error', onError);
    };
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function smtpCommand(socket: TLSSocket, command: string, expect: number): Promise<void> {
    socket.write(command + '\r\n');
  const reply = await readReply(socket);
  const code = parseSmtpReply(reply);
  if (code.code !== expect) {
    throw new Error('SMTP command failed (expected ' + expect + ', got ' + code.code + ')');
  }
}

export interface SmtpOptions {
  host: string;
  port: number;
  sender: string;
  user?: string;
  pass?: string;
}

export function createSmtpsMailTransport(options: SmtpOptions): MailTransport {
  return {
    name: 'smtps',
    async send(message: MailMessage) {
      const socket = await new Promise<TLSSocket>((resolve, reject) => {
        const s = tlsConnect({ host: options.host, port: options.port, servername: options.host }, () => resolve(s));
        s.once('error', reject);
      });
      try {
        const greeting = await readReply(socket);
        if (!greeting.startsWith('220')) throw new Error('SMTP server did not greet with 220');
        await smtpCommand(socket, 'EHLO nume.local', 250);
        if (options.user && options.pass) {
          const token = Buffer.from('\u0000' + options.user + '\u0000' + options.pass).toString('base64');
          await smtpCommand(socket, 'AUTH PLAIN ' + token, 235);
        }
        await smtpCommand(socket, 'MAIL FROM:<' + options.sender + '>', 250);
        await smtpCommand(socket, 'RCPT TO:<' + message.to + '>', 250);
        await smtpCommand(socket, 'DATA', 354);
        await smtpCommand(socket, buildMimeMessage(options.sender, message), 250);
        await smtpCommand(socket, 'QUIT', 221);
      } finally {
        socket.end();
      }
    },
  };
}
