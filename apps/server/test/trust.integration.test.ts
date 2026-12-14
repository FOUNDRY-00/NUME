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
const slug = "trust" + suffix;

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

d("trust scoring (Phase 18)", () => {
  let adminCookie = "";
  let userCookie = "";
  let userId = "";

  beforeAll(async () => {
    const admin = await setupUser("ta");
    const user = await setupUser("tu");
    adminCookie = admin.cookie;
    userCookie = user.cookie;
    const built = buildServer(env);
    await built.app.ready();
    await built.pool!.query("INSERT INTO platform_roles (user_id, role) SELECT id, 'admin' FROM users WHERE username = $1", [admin.username]);
    userId = (await built.pool!.query("SELECT id FROM users WHERE username = $1", [user.username])).rows[0].id;
    await built.app.close();
  });

  it("admin sees a computed trust band; members are denied", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const denied = await app.inject({ method: "GET", url: "/api/v1/admin/users/" + userId + "/trust", headers: { cookie: userCookie } });
    expect(denied.statusCode).toBe(403);
    const view = await app.inject({ method: "GET", url: "/api/v1/admin/users/" + userId + "/trust", headers: { cookie: adminCookie } });
    expect(view.statusCode).toBe(200);
    expect(view.json().band).toBe("standard");
    const recompute = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + userId + "/trust/recompute", headers: { cookie: adminCookie } });
    expect(recompute.statusCode).toBe(200);
    expect(recompute.json().signals.emailVerified).toBe(true);
    await app.close();
  });

  it("restricted accounts cannot post links but can post text", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const created = await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: userCookie }, payload: { slug, name: "Trust " + suffix } });
    expect(created.statusCode).toBe(200);
    await app.close();

    const built = buildServer(env);
    await built.app.ready();
    await built.pool!.query("INSERT INTO user_trust (user_id, score, band) VALUES ($1, 10, 'restricted') ON CONFLICT (user_id) DO UPDATE SET band = 'restricted', score = 10", [userId]);
    await built.app.close();

    const { app: app2 } = buildServer(env);
    await app2.ready();
    const link = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: userCookie },
      payload: { type: "link", title: "Suspicious deal", url: "https://spam.example/offer" },
    });
    expect(link.statusCode).toBe(403);
    const text = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: userCookie },
      payload: { type: "text", title: "Plain discussion", body: "Perfectly normal text." },
    });
    expect(text.statusCode).toBe(200);
    await app2.close();
  });
});
