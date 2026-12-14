import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createSharedRateLimiter, SEALED_PREFIX } from "@nume/core";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const baseEnv = () => ({
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-23-0123456789",
});

d("scale-out foundations (Phase 23)", () => {
  let cookie = "";
  let username = "";
  beforeAll(async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    username = "scl_" + suffix;
    const email = username + "@example.com";
    const password = "correct-horse-battery";
    const reg = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, username, password } });
    expect(reg.statusCode).toBe(201);
    const { verificationToken } = reg.json();
    await app.inject({ method: "GET", url: "/api/v1/auth/verify-email?token=" + encodeURIComponent(verificationToken) });
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: email, password } });
    expect(login.statusCode).toBe(200);
    cookie = String(login.headers["set-cookie"]).split(";")[0] ?? "";
    await app.close();
  });

  it("runs the full API through the resilient read-routing pool", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const me = await app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    const health = await app.inject({ method: "GET", url: "/readyz" });
    expect(health.statusCode).toBe(200);
    await app.close();
  });

  it("enforces shared rate limits across checks and persists the counters", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const limiter = createSharedRateLimiter(pool!, 60000);
    const key = "test:" + suffix;
    const first = await limiter.check(key, 2);
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(1);
    const second = await limiter.check(key, 2);
    expect(second.allowed).toBe(true);
    expect(second.remaining).toBe(0);
    const third = await limiter.check(key, 2);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
    const row = await pool!.query("SELECT value FROM shared_kv WHERE key = $1", [limiter["bucketKey"] ?? "rl:" + key + ":" + Math.floor(Date.now() / 60000)]);
    expect(row.rows.length).toBeGreaterThan(0);
    // A second limiter instance (simulating another node) sees the same counter.
    const limiter2 = createSharedRateLimiter(pool!, 60000);
    const fromOtherNode = await limiter2.check(key, 2);
    expect(fromOtherNode.allowed).toBe(false);
    await app.close();
  });

  it("supports the shared cache store with TTLs and deletes", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const store = (await import("@nume/core")).createPgCacheStore(pool!);
    await store.set("k1:" + suffix, { hello: "world" }, 60000);
    expect(await store.get("k1:" + suffix)).toEqual({ hello: "world" });
    await store.del("k1:" + suffix);
    expect(await store.get("k1:" + suffix)).toBeNull();
    await app.close();
  });

  it("seals federation signing keys at rest via the vault", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await pool!.query("UPDATE platform_config SET value = 'true'::jsonb WHERE key = 'federation_enabled'");
    const actor = await app.inject({ method: "GET", url: "/api/v1/ap/users/" + username });
    expect(actor.statusCode).toBe(200);
    expect(actor.json().publicKey.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    const keyRow = await pool!.query("SELECT private_key_pem FROM actor_keys WHERE user_id = (SELECT id FROM users WHERE username = $1)", [username]);
    expect(keyRow.rows[0].private_key_pem.startsWith(SEALED_PREFIX)).toBe(true);
    // The sealed key still works: outbound signing opens it (verified in the
    // federation suite); here we assert no plaintext key material is stored.
    expect(keyRow.rows[0].private_key_pem).not.toContain("BEGIN PRIVATE KEY");
    await app.close();
  });
});
