import { describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { signHttpRequest, verifyHttpRequest, buildDigest, AP_CONTENT_TYPE } from "../src/index.js";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

describe("HTTP signatures (Phase 22)", () => {
  const url = "https://remote.example/inbox/abc";
  const path = "/inbox/abc";
  const body = JSON.stringify({ type: "Follow", actor: "https://remote.example/users/bot" });

  it("round-trips a signed POST", () => {
    const headers = signHttpRequest({ method: "POST", url, keyId: "https://nume.test/users/alice#main-key", privateKeyPem: privatePem, body });
    const verdict = verifyHttpRequest({ method: "POST", path, headers, body, publicKeyPem: publicPem });
    expect(verdict.valid).toBe(true);
    expect(headers["Content-Type"]).toBe(AP_CONTENT_TYPE);
    expect(headers["Digest"]).toBe(buildDigest(body));
  });

  it("rejects a tampered body via the digest", () => {
    const headers = signHttpRequest({ method: "POST", url, keyId: "k", privateKeyPem: privatePem, body });
    const verdict = verifyHttpRequest({ method: "POST", path, headers, body: body + " ", publicKeyPem: publicPem });
    expect(verdict.valid).toBe(false);
    expect(verdict.reason).toBe("digest_mismatch");
  });

  it("rejects a tampered signature and a wrong key", () => {
    const headers = signHttpRequest({ method: "POST", url, keyId: "k", privateKeyPem: privatePem, body });
    const forged = { ...headers, Signature: headers["Signature"].replace(/signature="[A-Za-z0-9+/=]+"/, (m) => m.slice(0, -4) + 'AAAA"') };
    expect(verifyHttpRequest({ method: "POST", path, headers: forged, body, publicKeyPem: publicPem }).valid).toBe(false);
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const wrongPem = other.publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(verifyHttpRequest({ method: "POST", path, headers, body, publicKeyPem: wrongPem }).valid).toBe(false);
  });

  it("rejects missing signatures and unsupported algorithms", () => {
    expect(verifyHttpRequest({ method: "POST", path, headers: {}, body, publicKeyPem: publicPem }).reason).toBe("missing_signature");
    const headers = signHttpRequest({ method: "POST", url, keyId: "k", privateKeyPem: privatePem, body });
    const badAlg = { ...headers, Signature: headers["Signature"].replace("rsa-sha256", "hs2019") };
    expect(verifyHttpRequest({ method: "POST", path, headers: badAlg, body, publicKeyPem: publicPem }).reason).toBe("unsupported_algorithm");
  });

  it("signs query strings into the request target", () => {
    const urlWithQuery = "https://remote.example/inbox?batch=true";
    const headers = signHttpRequest({ method: "POST", url: urlWithQuery, keyId: "k", privateKeyPem: privatePem, body });
    const verdict = verifyHttpRequest({ method: "POST", path: "/inbox?batch=true", headers, body, publicKeyPem: publicPem });
    expect(verdict.valid).toBe(true);
  });
});
