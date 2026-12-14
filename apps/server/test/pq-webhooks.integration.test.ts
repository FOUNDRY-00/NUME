import { beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createWebhookDispatcher, WEBHOOK_SIGNATURE_HEADER, WEBHOOK_HYBRID_HEADER, signHybrid, verifyHybrid } from "@nume/core";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-25-0123456789",
};

const ed = generateKeyPairSync("ed25519");
const privPem = ed.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const pubPem = ed.publicKey.export({ type: "spki", format: "pem" }).toString();

async function setupUser(prefix: string) {
  const { app } = buildServer(env);
  await app.ready();
  const username = prefix + "_" + suffix;
  const email = username + "@example.com";
  const password = "correct-horse-battery";
  const reg = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, username, password } });
  expect(reg.statusCode).toBe(201);
  const { verificationToken } = reg.json();
  await app.inject({ method: "GET", url: "/api/v1/auth/verify-email?token=" + encodeURIComponent(verificationToken) });
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: email, password } });
  expect(login.statusCode).toBe(200);
  await app.close();
  return String(login.headers["set-cookie"]).split(";")[0] ?? "";
}

d("PQ-hybrid webhook deliveries (Phase 25)", () => {
  let cookie = "";
  let secret = "";
  beforeAll(async () => {
    cookie = await setupUser("pqw");
    const { app } = buildServer(env);
    await app.ready();
    const created = await app.inject({
      method: "POST", url: "/api/v1/me/webhooks", headers: { cookie },
      payload: { url: "https://pq-hooks.example/nume", topics: ["post.created"] },
    });
    expect(created.statusCode).toBe(201);
    secret = created.json().secret;
    await app.close();
  });

  it("delivers with both the v1 HMAC and the v2 Ed25519 signature", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    const hookId = (await pool!.query("SELECT id FROM webhooks WHERE url = $1", ["https://pq-hooks.example/nume"])).rows[0].id;
    await pool!.query(
      "INSERT INTO webhook_deliveries (webhook_id, topic, payload, status, next_attempt_at) VALUES ($1, 'post.created', $2::jsonb, 'pending', now())",
      [hookId, JSON.stringify({ postId: "00000000-0000-0000-0000-000000000000" })],
    );
    const captured: { url: string; headers: Record<string, string>; body: string }[] = [];
    const dispatcher = createWebhookDispatcher(pool!, async (url, headers, body) => {
      captured.push({ url, headers, body });
      return { ok: true, status: 200 };
    }, { hybridPrivateKeyPem: privPem });
    const delivered = await dispatcher.dispatchDue(10);
    expect(delivered).toBe(1);
    expect(captured).toHaveLength(1);
    const hit = captured[0]!;
    expect(hit.headers[WEBHOOK_SIGNATURE_HEADER]).toBeTruthy();
    expect(hit.headers[WEBHOOK_HYBRID_HEADER]).toContain("v2=ed25519:");
    const verdict = verifyHybrid(hit.body, hit.headers[WEBHOOK_HYBRID_HEADER], { hmacSecret: secret, ed25519PublicKeyPem: pubPem });
    expect(verdict.valid).toBe(true);
    expect(verdict.checked).toEqual(["hmac-sha256", "ed25519"]);
    // Same signing rule a receiver would cross-check with signHybrid:
    expect(signHybrid(hit.body, { hmacSecret: secret }).startsWith("t=")).toBe(true);
    await app.close();
  });
});
