/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const */
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-18-0123456789",
};
const suffix = randomBytes(4).toString("hex");

function mine(challenge: string, difficulty: number): string {
  for (let nonce = 0; nonce < 10000000; nonce++) {
    const hash = createHash("sha256").update(challenge + ":" + nonce).digest("hex");
    if (hash.startsWith("0".repeat(difficulty))) return String(nonce);
  }
  throw new Error("no nonce found");
}

d("proof-of-work registration (Phase 18)", () => {
  let pool: any = null;
  beforeAll(async () => {
    const built = buildServer(env);
    await built.app.ready();
    pool = built.pool;
    await pool.query("UPDATE platform_config SET value = 'true'::jsonb WHERE key = 'registration_pow_required'");
  });

  it("reports the PoW requirement and issues challenges", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const status = await app.inject({ method: "GET", url: "/api/v1/auth/pow-status" });
    expect(status.statusCode).toBe(200);
    expect(status.json().required).toBe(true);
    const challenge = await app.inject({ method: "GET", url: "/api/v1/auth/pow-challenge" });
    expect(challenge.statusCode).toBe(200);
    expect(challenge.json().difficulty).toBe(4);
    await app.close();
  });

  it("rejects registration without or with an invalid proof", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const none = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "pown_" + suffix + "@example.com", username: "pown_" + suffix, password: "correct-horse-battery" },
    });
    expect(none.statusCode).toBe(403);
    const bad = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "pown_" + suffix + "@example.com", username: "pown_" + suffix, password: "correct-horse-battery", pow: { challenge: "abcd1234abcd1234", nonce: "1" } },
    });
    expect(bad.statusCode).toBe(403);
    await app.close();
  });

  it("accepts a valid proof exactly once and honors the toggle", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const challengeRes = await app.inject({ method: "GET", url: "/api/v1/auth/pow-challenge" });
    const challenge = challengeRes.json().challenge as string;
    const nonce = mine(challenge, 4);
    const ok = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "powok_" + suffix + "@example.com", username: "powok_" + suffix, password: "correct-horse-battery", pow: { challenge, nonce } },
    });
    expect(ok.statusCode).toBe(201);
    const replay = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "powre_" + suffix + "@example.com", username: "powre_" + suffix, password: "correct-horse-battery", pow: { challenge, nonce } },
    });
    expect(replay.statusCode).toBe(403);
    await app.close();

    await pool.query("UPDATE platform_config SET value = 'false'::jsonb WHERE key = 'registration_pow_required'");
    const { app: app2 } = buildServer(env);
    await app2.ready();
    const open = await app2.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "powoff_" + suffix + "@example.com", username: "powoff_" + suffix, password: "correct-horse-battery" },
    });
    expect(open.statusCode).toBe(201);
    await app2.close();
  });
});
