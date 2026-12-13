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
  APP_SECRET: "test-secret-for-phase-10-0123456789",
};
const suffix = randomBytes(4).toString("hex");
let cookie = "";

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

d("notifications API (Phase 10)", () => {
  beforeAll(async () => {
    const user = await setupUser("n1");
    cookie = user.cookie;
  });

  it("requires authentication", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const anon = await app.inject({ method: "GET", url: "/api/v1/me/notifications" });
    expect(anon.statusCode).toBe(401);
    const count = await app.inject({ method: "GET", url: "/api/v1/me/notifications/unread-count" });
    expect(count.statusCode).toBe(401);
    await app.close();
  });

  it("lists an empty inbox and zero unread count for a new user", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const list = await app.inject({ method: "GET", url: "/api/v1/me/notifications", headers: { cookie } });
    expect(list.statusCode).toBe(200);
    expect(list.json().notifications).toEqual([]);
    const count = await app.inject({ method: "GET", url: "/api/v1/me/notifications/unread-count", headers: { cookie } });
    expect(count.json().unread).toBe(0);
    await app.close();
  });

  it("returns default prefs and persists partial updates", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const get = await app.inject({ method: "GET", url: "/api/v1/me/notification-prefs", headers: { cookie } });
    expect(get.json()).toEqual({ mentions: true, replies: true, follows: true, moderation: true });
    const put = await app.inject({ method: "PUT", url: "/api/v1/me/notification-prefs", headers: { cookie }, payload: { replies: false } });
    expect(put.statusCode).toBe(200);
    expect(put.json().replies).toBe(false);
    expect(put.json().mentions).toBe(true);
    const bad = await app.inject({ method: "PUT", url: "/api/v1/me/notification-prefs", headers: { cookie }, payload: { replies: "no" } });
    expect(bad.statusCode).toBe(400);
    const empty = await app.inject({ method: "PUT", url: "/api/v1/me/notification-prefs", headers: { cookie }, payload: {} });
    expect(empty.statusCode).toBe(400);
    await app.close();
  });

  it("validates read-state payloads and tolerates unknown ids", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const bad = await app.inject({
      method: "POST", url: "/api/v1/me/notifications/read",
      headers: { cookie },
      payload: { ids: ["not-a-uuid"] },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({
      method: "POST", url: "/api/v1/me/notifications/read",
      headers: { cookie },
      payload: { ids: ["00000000-0000-0000-0000-000000000000"] },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().marked).toBe(0);
    await app.close();
  });
});
