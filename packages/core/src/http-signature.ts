/**
 * Dependency-free HTTP message signatures (draft-cavage-12 subset) for
 * ActivityPub federation (Phase 22): RSA-SHA256 over (request-target),
 * host, date, digest and content-type headers.
 */
import { createHash, createSign, createVerify } from 'node:crypto';

export const AP_CONTENT_TYPE = 'application/activity+json';

export function buildDigest(body: string): string {
  return 'SHA-256=' + createHash('sha256').update(body, 'utf8').digest('base64');
}

function parseSignatureHeader(header: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header.split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    let value = part.slice(idx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

export interface SignedRequestParts {
  method: string;
  url: string;
  keyId: string;
  privateKeyPem: string;
  body: string;
  contentType?: string;
}

/** Sign an outbound ActivityPub POST; returns the headers to attach. */
export function signHttpRequest(input: SignedRequestParts): Record<string, string> {
  const url = new URL(input.url);
  const pathWithQuery = url.pathname + url.search;
  const date = new Date().toUTCString();
  const digest = buildDigest(input.body);
  const contentType = input.contentType ?? AP_CONTENT_TYPE;
  const headers = ['(request-target)', 'host', 'date', 'digest', 'content-type'];
  const signingString =
    '(request-target): ' + input.method.toLowerCase() + ' ' + pathWithQuery + '\n' +
    'host: ' + url.host + '\n' +
    'date: ' + date + '\n' +
    'digest: ' + digest + '\n' +
    'content-type: ' + contentType;
  const signature = createSign('RSA-SHA256').update(signingString, 'utf8').sign(input.privateKeyPem, 'base64');
  const signatureHeader =
    'keyId="' + input.keyId + '",algorithm="rsa-sha256",headers="' + headers.join(' ') + '",signature="' + signature + '"';
  return {
    Host: url.host,
    Date: date,
    Digest: digest,
    'Content-Type': contentType,
    Signature: signatureHeader,
  };
}

export interface VerifyInput {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string;
  publicKeyPem: string;
}

/** Verify an inbound signed request against a known public key. */
export function verifyHttpRequest(input: VerifyInput): { valid: boolean; reason?: string } {
  const header = input.headers['signature'];
  if (!header) return { valid: false, reason: 'missing_signature' };
  const parsed = parseSignatureHeader(header);
  const signature = parsed['signature'];
  const algorithm = parsed['algorithm'] ?? 'rsa-sha256';
  if (!signature || algorithm !== 'rsa-sha256') return { valid: false, reason: 'unsupported_algorithm' };
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers)) {
    if (typeof v === 'string') lower[k.toLowerCase()] = v;
  }
  const headersList = (parsed['headers'] ?? 'date').split(' ').filter(Boolean);
  const lines: string[] = [];
  for (const h of headersList) {
    if (h === '(request-target)') {
      lines.push('(request-target): ' + input.method.toLowerCase() + ' ' + input.path);
      continue;
    }
    const value = lower[h.toLowerCase()];
    if (value === undefined) return { valid: false, reason: 'missing_header:' + h };
    lines.push(h.toLowerCase() + ': ' + value);
  }
  const ok = createVerify('RSA-SHA256').update(lines.join('\n'), 'utf8').verify(input.publicKeyPem, signature, 'base64');
  if (!ok) return { valid: false, reason: 'bad_signature' };
  const digest = lower['digest'];
  if (digest !== undefined && digest.trim() !== buildDigest(input.body)) {
    return { valid: false, reason: 'digest_mismatch' };
  }
  return { valid: true };
}
