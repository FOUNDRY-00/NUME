/**
 * Phase 18: dependency-free registration proof-of-work.
 * The client must find a nonce so that SHA-256(challenge:nonce) starts
 * with `difficulty` hex zeros. Cheap to verify, expensive to mass-produce.
 */
import { createHash, randomBytes } from "node:crypto";

export const DEFAULT_POW_DIFFICULTY = 4;
export const POW_ALGORITHM = "sha256";

export function generateChallenge(bytes = 16): string {
  return randomBytes(bytes).toString("hex");
}

export function meetsDifficulty(hashHex: string, difficulty: number): boolean {
  return hashHex.startsWith("0".repeat(difficulty));
}

export function verifyProof(challenge: string, nonce: string, difficulty: number): boolean {
  if (!/^[0-9a-f]{8,64}$/.test(challenge) || !/^\d{1,12}$/.test(nonce)) return false;
  const hash = createHash("sha256").update(challenge + ":" + nonce).digest("hex");
  return meetsDifficulty(hash, difficulty);
}
