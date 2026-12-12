import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateTotpSecret, otpauthUrl, totpCode, verifyTotp } from "../src/modules/identity/totp.js";
import { decryptSecret, deriveKey, encryptSecret } from "../src/modules/identity/secretbox.js";
import { hashPassword, validatePasswordStrength, verifyPassword } from "../src/modules/identity/passwords.js";
import { generateToken, hashToken } from "../src/modules/identity/tokens.js";

describe("TOTP (RFC 6238)", () => {
  // RFC 6238 test vector: base32("12345678901234567890") at T=59s, SHA1, 6 digits
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  it("matches the RFC test vector", () => {
    expect(totpCode(secret, 59_000)).toBe("287082");
  });

  it("accepts codes within the window and rejects others", () => {
    const code = totpCode(secret, Date.now());
    expect(verifyTotp(secret, code, Date.now())).toBe(true);
    expect(verifyTotp(secret, code, Date.now() + 120_000)).toBe(false);
    expect(verifyTotp(secret, "abc", Date.now())).toBe(false);
  });

  it("round-trips base32 and generates valid secrets", () => {
    const s = generateTotpSecret();
    expect(s.length).toBe(32);
    expect(base32Encode(base32Decode(s))).toBe(s);
    expect(otpauthUrl(s, "user@example.com")).toContain("otpauth://totp/");
  });
});

describe("secretbox (AES-256-GCM)", () => {
  const key = deriveKey("test-app-secret");
  it("round-trips and rejects tampering", () => {
    const enc = encryptSecret(key, "JBSWY3DPEHPK3PXP");
    expect(decryptSecret(key, enc)).toBe("JBSWY3DPEHPK3PXP");
    const tampered = enc.slice(0, -2) + (enc.endsWith("AA") ? "BB" : "AA");
    expect(() => decryptSecret(key, tampered)).toThrow();
  });
});

describe("passwords (Argon2id)", () => {
  it("hashes and verifies", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
  });

  it("enforces strength rules", () => {
    expect(validatePasswordStrength("short", "a@b.c", "user")).toMatch(/at least 10/);
    expect(validatePasswordStrength("a@b.cpassword", "a@b.c", "user")).toMatch(/email/);
    expect(validatePasswordStrength("good-password-1", "a@b.c", "user")).toBeNull();
  });
});

describe("tokens", () => {
  it("generates unique tokens with stable hashes", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).not.toBe(hashToken(b));
    expect(hashToken(a)).toHaveLength(64);
  });
});
