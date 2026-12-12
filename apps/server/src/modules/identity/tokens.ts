import { createHash, randomBytes } from 'node:crypto';

/** Opaque, high-entropy tokens. Only SHA-256 hashes are stored. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
