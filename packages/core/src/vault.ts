/**
 * Secrets vault (Phase 23): envelope encryption for secrets at rest
 * (actor signing keys today). AES-256-GCM with a context-derived key via
 * HKDF from the master secret (APP_SECRET). Sealed values are
 * self-describing ("nume.v1.…" prefix) and tamper-detecting.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export const SEALED_PREFIX = 'nume.v1.';

export interface SecretVault {
  seal(plaintext: string): string;
  open(sealed: string): string;
  isSealed(value: string): boolean;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export function createSecretVault(masterSecret: string, context = 'nume-vault'): SecretVault {
  const key = Buffer.from(hkdfSync('sha256', masterSecret, 'nume-vault-salt', context, 32));
  return {
    isSealed(value: string): boolean {
      return value.startsWith(SEALED_PREFIX);
    },
    seal(plaintext: string): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return SEALED_PREFIX + b64url(iv) + '.' + b64url(tag) + '.' + b64url(ciphertext);
    },
    open(sealed: string): string {
      if (!sealed.startsWith(SEALED_PREFIX)) throw new Error('vault: not a sealed value');
      const parts = sealed.slice(SEALED_PREFIX.length).split('.');
      if (parts.length !== 3) throw new Error('vault: malformed sealed value');
      const iv = Buffer.from(parts[0]!, 'base64url');
      const tag = Buffer.from(parts[1]!, 'base64url');
      const ciphertext = Buffer.from(parts[2]!, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      try {
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch {
        throw new Error('vault: authentication failed (wrong master secret or tampered value)');
      }
    },
  };
}
