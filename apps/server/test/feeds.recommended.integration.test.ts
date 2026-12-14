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
  APP_SECRET: "test-secret-for-phase-19b-012345678",
};
const suffix = randomBytes(4).toString("hex");
const slugA = "reca" + suffix;
const slugB = "recb" + suffix;
let aliceCookie = "";
let carolPostId = "";
let davePostId = "";
let alicePostId = "";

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
  return { cookie: String(login.headers["set-cookie"]).split(";")[0] ?? "" };
}

d("recommendation feed (Phase 19)", () => {
  beforeAll(async () => {
    const alice = await setupUser("alice");
    const carol = await setupUser("carol");
    const dave = await setupUser("dave");
    aliceCookie = alice.cookie;
    const { app } = buildServer(env);
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: aliceCookie }, payload: { slug: slugA, name: "Gardeners " + suffix, description: "growing" } });
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: dave.cookie }, payload: { slug: slugB, name: "Astronomy " + suffix, description: "stars" } });
    await app.inject({ method: "POST", url: "/api/v1/communities/" + slugA + "/join", headers: { cookie: carol.cookie } });
    const p1 = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slugA + "/posts", headers: { cookie: carol.cookie },
      payload: { type: "text", title: "Compost tea recipe", body: "Brew compost tea for soil life." },
    });
    carolPostId = p1.json().postId;
    const p2 = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slugB + "/posts", headers: { cookie: dave.cookie },
      payload: { type: "text", title: "Saturn viewing night", body: "Rings are visible this week." },
    });
    davePostId = p2.json().postId;
    const p3 = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slugA + "/posts", headers: { cookie: aliceCookie },
      payload: { type: "text", title: "My own garden log", body: "Personal post by the viewer." },
    });
    alicePostId = p3.json().postId;
    // Alice engages with the community (vote), which also builds her feed_signals.
    await app.inject({ method: "POST", url: "/api/v1/posts/" + carolPostId + "/vote", headers: { cookie: aliceCookie }, payload: { value: 1 } });
    await app.close();
  });

  it("requires authentication", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/feeds/recommended" });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it("never recommends the viewer's own or already-voted posts", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/feeds/recommended", headers: { cookie: aliceCookie } });
    expect(res.statusCode).toBe(200);
    const ids: string[] = res.json().posts.map((p: { id: string }) => p.id);
    expect(ids).not.toContain(alicePostId);
    expect(ids).not.toContain(carolPostId); // already voted
    expect(ids).toContain(davePostId);
    expect(res.json().posts[0].rankScore).toBeDefined();
    await app.close();
  });

  it("respects the recommendations_enabled kill switch", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    await pool.query("UPDATE platform_config SET value = 'false'::jsonb WHERE key = 'recommendations_enabled'");
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/feeds/recommended", headers: { cookie: aliceCookie } });
      expect(res.statusCode).toBe(403);
    } finally {
      await pool.query("UPDATE platform_config SET value = 'true'::jsonb WHERE key = 'recommendations_enabled'");
    }
    const again = await app.inject({ method: "GET", url: "/api/v1/feeds/recommended", headers: { cookie: aliceCookie } });
    expect(again.statusCode).toBe(200);
    await app.close();
  });
});
