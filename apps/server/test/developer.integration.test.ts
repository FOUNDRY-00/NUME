/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const */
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
  APP_SECRET: "test-secret-for-phase-14-0123456789",
};
const suffix = randomBytes(4).toString("hex");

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
  return { cookie: String(login.headers["set-cookie"]).split(";")[0] ?? "", username };
}

d("developer API & rate tiers (Phase 14)", () => {
  let userCookie = "";
  let adminCookie = "";

  beforeAll(async () => {
    const user = await setupUser("dv");
    userCookie = user.cookie;
    const admin = await setupUser("da");
    adminCookie = admin.cookie;
    const built = buildServer(env);
    await built.app.ready();
    await built.pool!.query("INSERT INTO platform_roles (user_id, role) SELECT id, 'admin' FROM users WHERE username = $1", [admin.username]);
    await built.app.close();
  });

  it("creates keys, shows them only as prefixes, and the plaintext works exactly once-visible", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const created = await app.inject({ method: "POST", url: "/api/v1/me/api-keys", headers: { cookie: userCookie }, payload: { name: "ci-bot" } });
    expect(created.statusCode).toBe(201);
    const body = created.json();
    expect(body.key).toContain("nume_");
    expect(body.tier).toBe("standard");
    const list = await app.inject({ method: "GET", url: "/api/v1/me/api-keys", headers: { cookie: userCookie } });
    expect(list.statusCode).toBe(200);
    const listed = list.json().keys[0];
    expect(listed.id).toBe(body.id);
    expect(listed.prefix.length).toBeLessThan(body.key.length);
    expect(JSON.stringify(listed)).not.toContain(body.key);
    globalThis.__devKey = body;
    await app.close();
  });

  it("authenticates dev endpoints and publishes rate-limit headers", async () => {
    const key = (globalThis as Record<string, any>).__devKey;
    const { app } = buildServer(env);
    await app.ready();
    const ping = await app.inject({ method: "GET", url: "/api/v1/dev/ping", headers: { authorization: "Bearer " + key.key } });
    expect(ping.statusCode).toBe(200);
    expect(ping.json().pong).toBe(true);
    expect(Number(ping.headers["x-ratelimit-limit"])).toBe(60);
    const me = await app.inject({ method: "GET", url: "/api/v1/dev/me", headers: { authorization: "Bearer " + key.key } });
    expect(me.statusCode).toBe(200);
    expect(me.json().key.tier).toBe("standard");
    const noKey = await app.inject({ method: "GET", url: "/api/v1/dev/ping" });
    expect(noKey.statusCode).toBe(401);
    const badKey = await app.inject({ method: "GET", url: "/api/v1/dev/ping", headers: { authorization: "Bearer nume_totally-fake" } });
    expect(badKey.statusCode).toBe(401);
    const limits = await app.inject({ method: "GET", url: "/api/v1/dev/rate-limits", headers: { authorization: "Bearer " + key.key } });
    expect(limits.json().limits.perMinute).toBe(60);
    await app.close();
  });

  it("enforces the per-minute tier limit with 429s", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const created = await app.inject({ method: "POST", url: "/api/v1/me/api-keys", headers: { cookie: userCookie }, payload: { name: "flood" } });
    const key = created.json().key;
    let tooMany = 0;
    for (let i = 0; i < 62; i++) {
      const res = await app.inject({ method: "GET", url: "/api/v1/dev/ping", headers: { authorization: "Bearer " + key } });
      if (res.statusCode === 429) tooMany += 1;
    }
    expect(tooMany).toBeGreaterThan(0);
    await app.close();
  });

  it("keys can be revoked and usage is journaled per day", async () => {
    const key = (globalThis as Record<string, any>).__devKey;
    const { app } = buildServer(env);
    await app.ready();
    const usage = await app.inject({ method: "GET", url: "/api/v1/me/api-keys/" + key.id + "/usage", headers: { cookie: userCookie } });
    expect(usage.statusCode).toBe(200);
    expect(usage.json().usage.length).toBeGreaterThan(0);
    const revoke = await app.inject({ method: "DELETE", url: "/api/v1/me/api-keys/" + key.id, headers: { cookie: userCookie } });
    expect(revoke.statusCode).toBe(200);
    const dead = await app.inject({ method: "GET", url: "/api/v1/dev/ping", headers: { authorization: "Bearer " + key.key } });
    expect(dead.statusCode).toBe(401);
    const reRevoke = await app.inject({ method: "DELETE", url: "/api/v1/me/api-keys/" + key.id, headers: { cookie: userCookie } });
    expect(reRevoke.statusCode).toBe(404);
    await app.close();
  });

  it("admins can move keys between monetization tiers", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const created = await app.inject({ method: "POST", url: "/api/v1/me/api-keys", headers: { cookie: userCookie }, payload: { name: "vip" } });
    const key = created.json();
    const promote = await app.inject({ method: "POST", url: "/api/v1/admin/api-keys/" + key.id + "/tier", headers: { cookie: adminCookie }, payload: { tier: "elevated" } });
    expect(promote.statusCode).toBe(200);
    expect(promote.json().tier).toBe("elevated");
    const live = await app.inject({ method: "GET", url: "/api/v1/dev/me", headers: { authorization: "Bearer " + key.key } });
    expect(live.json().key.tier).toBe("elevated");
    const badTier = await app.inject({ method: "POST", url: "/api/v1/admin/api-keys/" + key.id + "/tier", headers: { cookie: adminCookie }, payload: { tier: "platinum" } });
    expect(badTier.statusCode).toBe(400);
    const notAdmin = await app.inject({ method: "POST", url: "/api/v1/admin/api-keys/" + key.id + "/tier", headers: { cookie: userCookie }, payload: { tier: "internal" } });
    expect(notAdmin.statusCode).toBe(403);
    await app.close();
  });
});
