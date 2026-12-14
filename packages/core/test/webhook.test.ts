import { describe, expect, it } from "vitest";
import {
  signWebhookPayload,
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_MAX_ATTEMPTS,
} from "../src/webhook.js";

describe("webhook signatures (Phase 20)", () => {
  const secret = "nume_whs_test";
  const body = JSON.stringify({ topic: "post.created", id: "abc" });
  const now = 1_700_000_000;

  it("round-trips a signature", () => {
    const header = signWebhookPayload(secret, body, now);
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, body, header, 300, now)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const header = signWebhookPayload(secret, body, now);
    expect(verifyWebhookSignature(secret, body + " ", header, 300, now)).toBe(false);
  });

  it("rejects a wrong secret", () => {
    const header = signWebhookPayload(secret, body, now);
    expect(verifyWebhookSignature("nume_whs_other", body, header, 300, now)).toBe(false);
  });

  it("enforces the timestamp tolerance", () => {
    const header = signWebhookPayload(secret, body, now);
    expect(verifyWebhookSignature(secret, body, header, 300, now + 301)).toBe(false);
    expect(verifyWebhookSignature(secret, body, header, 300, now + 299)).toBe(true);
  });

  it("rejects malformed headers", () => {
    expect(verifyWebhookSignature(secret, body, "", 300, now)).toBe(false);
    expect(verifyWebhookSignature(secret, body, "v1=deadbeef", 300, now)).toBe(false);
    expect(verifyWebhookSignature(secret, body, "t=abc,v1=" + "0".repeat(64), 300, now)).toBe(false);
  });

  it("exposes stable constants", () => {
    expect(WEBHOOK_SIGNATURE_HEADER).toBe("X-NUME-Signature");
    expect(WEBHOOK_MAX_ATTEMPTS).toBe(5);
  });
});
