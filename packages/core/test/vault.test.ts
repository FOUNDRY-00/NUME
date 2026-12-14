import { describe, expect, it } from "vitest";
import { createSecretVault, SEALED_PREFIX } from "../src/index.js";

describe("secrets vault (Phase 23)", () => {
  const vault = createSecretVault("master-secret-for-tests");

  it("seals and opens a secret round-trip", () => {
    const secret = "-----BEGIN PRIVATE KEY-----MIItest-----END PRIVATE KEY-----";
    const sealed = vault.seal(secret);
    expect(sealed.startsWith(SEALED_PREFIX)).toBe(true);
    expect(sealed).not.toContain("MIItest");
    expect(vault.open(sealed)).toBe(secret);
  });

  it("produces a fresh ciphertext per seal (random IV)", () => {
    expect(vault.seal("same")).not.toBe(vault.seal("same"));
  });

  it("detects tampering", () => {
    const sealed = vault.seal("secret");
    const parts = sealed.slice(SEALED_PREFIX.length).split(".");
    const tampered = SEALED_PREFIX + parts[0] + "." + parts[1] + "." + Buffer.from("evil-bytes").toString("base64url");
    expect(() => vault.open(tampered)).toThrow("authentication failed");
  });

  it("rejects values from a different master secret", () => {
    const other = createSecretVault("a-different-secret");
    const sealed = vault.seal("secret");
    expect(() => other.open(sealed)).toThrow("authentication failed");
  });

  it("recognizes sealed vs legacy plaintext values", () => {
    expect(vault.isSealed(vault.seal("x"))).toBe(true);
    expect(vault.isSealed("-----BEGIN PRIVATE KEY-----")).toBe(false);
  });
});
