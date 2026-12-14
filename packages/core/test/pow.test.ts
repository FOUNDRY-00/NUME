import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { generateChallenge, meetsDifficulty, verifyProof, DEFAULT_POW_DIFFICULTY } from "../src/pow.js";

function mine(challenge: string, difficulty: number): string {
  for (let nonce = 0; nonce < 10000000; nonce++) {
    const hash = createHash("sha256").update(challenge + ":" + nonce).digest("hex");
    if (meetsDifficulty(hash, difficulty)) return String(nonce);
  }
  throw new Error("no nonce found");
}

describe("registration proof-of-work (Phase 18)", () => {
  it("accepts a mined proof and rejects everything else", () => {
    const challenge = generateChallenge();
    const nonce = mine(challenge, DEFAULT_POW_DIFFICULTY);
    expect(verifyProof(challenge, nonce, DEFAULT_POW_DIFFICULTY)).toBe(true);
    expect(verifyProof(challenge, "999999999", DEFAULT_POW_DIFFICULTY)).toBe(false);
    expect(verifyProof(challenge, nonce, DEFAULT_POW_DIFFICULTY + 1)).toBe(false);
  });

  it("rejects malformed input without hashing", () => {
    expect(verifyProof("short", "1", 4)).toBe(false);
    expect(verifyProof(generateChallenge(), "-1", 4)).toBe(false);
    expect(verifyProof(generateChallenge(), "12ab", 4)).toBe(false);
  });
});
