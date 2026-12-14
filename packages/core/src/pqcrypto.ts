/**
 * Post-quantum readiness (Phase 25): a hybrid webhook signature envelope
 * (X-NUME-Signature-v2) carrying the current HMAC-SHA256 signature
 * alongside an asymmetric signature in a versioned, algorithm-tagged
 * slot. Ed25519 fills the slot today; an NIST PQC signature algorithm
 * (e.g. ML-DSA) drops in behind the same envelope with no format change
 * for receivers. SHA3-256 is provided for hash agility.
 */
import { createHash, createHmac, sign as signAsymmetric, verify as verifyAsymmetric, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_HYBRID_HEADER = 'X-NUME-Signature-v2';
export const PQ_READY_ALGORITHMS = ['ed25519'] as const;
export type PqAlgorithm = (typeof PQ_READY_ALGORITHMS)[number];

export function sha3_256(input: string): string {
  return createHash('sha3-256').update(input, 'utf8').digest('hex');
}

export interface HybridSignOptions {
  hmacSecret: string;
  ed25519PrivateKeyPem?: string;
  timestampSeconds?: number;
}

export function signHybrid(payload: string, options: HybridSignOptions): string {
  const t = String(Math.floor(options.timestampSeconds ?? Date.now() / 1000));
  const mac = createHmac('sha256', options.hmacSecret).update(t + '.' + payload).digest('hex');
  let header = 't=' + t + ',v1=' + mac;
  if (options.ed25519PrivateKeyPem) {
    const sig = signAsymmetric(null, Buffer.from(t + '.' + payload, 'utf8'), options.ed25519PrivateKeyPem).toString('base64url');
    header += ',v2=ed25519:' + sig;
  }
  return header;
}

export interface HybridVerifyOptions {
  hmacSecret: string;
  ed25519PublicKeyPem?: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}

export function verifyHybrid(
  payload: string,
  header: string,
  options: HybridVerifyOptions,
): { valid: boolean; reason?: string; checked: string[] } {
  const parts: Record<string, string> = {};
  for (const part of String(header).split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    parts[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  const checked: string[] = [];
  const t = parts['t'];
  const v1 = parts['v1'];
  if (!t || !v1) return { valid: false, reason: 'missing_v1', checked };
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(t)) > (options.toleranceSeconds ?? 300)) {
    return { valid: false, reason: 'timestamp_out_of_tolerance', checked };
  }
  const expected = createHmac('sha256', options.hmacSecret).update(t + '.' + payload).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { valid: false, reason: 'bad_hmac', checked };
  checked.push('hmac-sha256');
  const v2 = parts['v2'];
  if (v2 === undefined) return { valid: true, checked }; // migration period: v1-only stays valid
  const colon = v2.indexOf(':');
  const alg = colon === -1 ? '' : v2.slice(0, colon);
  const sig = colon === -1 ? '' : v2.slice(colon + 1);
  if (!(PQ_READY_ALGORITHMS as readonly string[]).includes(alg)) {
    return { valid: false, reason: 'unsupported_v2_algorithm', checked };
  }
  if (!options.ed25519PublicKeyPem) return { valid: false, reason: 'no_key_for_v2_algorithm', checked };
  const ok = verifyAsymmetric(null, Buffer.from(t + '.' + payload, 'utf8'), options.ed25519PublicKeyPem, Buffer.from(sig, 'base64url'));
  if (!ok) return { valid: false, reason: 'bad_v2_signature', checked };
  checked.push('ed25519');
  return { valid: true, checked };
}
