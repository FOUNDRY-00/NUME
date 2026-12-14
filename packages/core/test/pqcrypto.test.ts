import { describe, expect, it } from "vitest";
import { generateKeyPairSync, createHash } from "node:crypto";
import { signHybrid, verifyHybrid, sha3_256, WEBHOOK_HYBRID_HEADER, signWebhookPayload, verifyWebhookSignature } from "../src/index.js";

const ed = generateKeyPairSync("ed25519");
const privPem = ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const pubPem = ed.publicKey.export({ type: "spki", format: "pem" }).toString();

describe("post-quantum hybrid signatures (Phase 25)", () => {
  const payload = JSON.stringify({ topic: "post.created", body: "hello" });

  it("round-trips a hybrid header with both algorithms checked", () => {
    const header = signHybrid(payload, { hmacSecret: "whsec", ed25519PrivateKeyPem: privPem, timestampSeconds: 1000 });
    const verdict = verifyHybrid(payload, header, { hmacSecret: "whsec", ed25519PublicKeyPem: pubPem, nowSeconds: 1200 });
    expect(verdict.valid).toBe(true);
    expect(verdict.checked).toEqual(["hmac-sha256", "ed25519"]);
    expect(header).toContain("v2=ed25519:");
  });

  it("stays valid v1-only (migration period)", () => {
    const header = signHybrid(payload, { hmacSecret: "whsec", timestampSeconds: 1000 });
    const verdict = verifyHybrid(payload, header, { hmacSecret: "whsec", ed25519PublicKeyPem: pubPem, nowSeconds: 1200 });
    expect(verdict.valid).toBe(true);
    expect(verdict.checked).toEqual(["hmac-sha256"]);
  });

  it("rejects a tampered payload for both algorithms", () => {
    const header = signHybrid(payload, { hmacSecret: "whsec", ed25519PrivateKeyPem: privPem, timestampSeconds: 1000 });
    expect(verifyHybrid(payload + " ", header, { hmacSecret: "whsec", ed25519PublicKeyPem: pubPem, nowSeconds: 1200 }).valid).toBe(false);
  });

  it("rejects a wrong Ed25519 key and an unknown algorithm", () => {
    const header = signHybrid(payload, { hmacSecret: "whsec", ed25519PrivateKeyPem: privPem, timestampSeconds: 1000 });
    const other = generateKeyPairSync("ed25519");
    const wrongPub = other.publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(verifyHybrid(payload, header, { hmacSecret: "whsec", ed25519PublicKeyPem: wrongPub, nowSeconds: 1200 }).valid).toBe(false);
    const unknown = header.replace("v2=ed25519:", "v2=mldsa44:");
    expect(verifyHybrid(payload, unknown, { hmacSecret: "whsec", ed25519PublicKeyPem: pubPem, nowSeconds: 1200 }).reason).toBe("unsupported_v2_algorithm");
  });

  it("keeps v1 compatibility intact", () => {
    const header = signWebhookPayload("whsec", payload, 1000);
    expect(verifyWebhookSignature("whsec", payload, header, 300, 1200)).toBe(true);
  });

  it("provides SHA3-256 hash agility", () => {
    const digest = sha3_256("abc");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).not.toBe(createHash("sha256").update("abc").digest("hex"));
    expect(sha3_256("abc")).toBe(digest);
  });

  it("exposes the hybrid header name for transports", () => {
    expect(WEBHOOK_HYBRID_HEADER).toBe("X-NUME-Signature-v2");
  });
});
