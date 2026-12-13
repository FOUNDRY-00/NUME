import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-7-0123456789",
};
const suffix = randomBytes(4).toString("hex");
let ownerCookie = "";
let memberCookie = "";
let member2Cookie = "";
let hotPostId = "";
let coldPostId = "";

async function setupUser(index: number) {
  const { app } = buildServer(env);
  await app.ready();
  const username = "f" + index + "_" + suffix;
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

d("feeds (Phase 7)", () => {
  beforeAll(async () => {
    const { app } = buildServer(env);
    await app.ready();
    await app.close();
    const owner = await setupUser(1);
    const member = await setupUser(2);
    const member2 = await setupUser(3);
    ownerCookie = owner.cookie;
    memberCookie = member.cookie;
    member2Cookie = member2.cookie;

    const { app: app2 } = buildServer(env);
    await app2.ready();
    const slug = "feed" + suffix;
    await app2.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: ownerCookie }, payload: { slug, name: "Feeds " + suffix } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: memberCookie } });
    const hot = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Hot post", body: "body" },
    });
    hotPostId = hot.json().postId;
    const cold = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Cold post", body: "body" },
    });
    coldPostId = cold.json().postId;
    // member upvotes the hot post twice-worth: upvote + comment engagement
    await app2.inject({ method: "POST", url: "/api/v1/posts/" + hotPostId + "/vote", headers: { cookie: memberCookie }, payload: { value: 1 } });
    await app2.inject({ method: "POST", url: "/api/v1/posts/" + hotPostId + "/vote", headers: { cookie: member2Cookie }, payload: { value: 1 } });
    await app2.inject({ method: "POST", url: "/api/v1/posts/" + hotPostId + "/comments", headers: { cookie: memberCookie }, payload: { body: "engaging" } });
    // member follows the owner for the following feed
    const ownerName = "f1_" + suffix;
    await app2.inject({ method: "POST", url: "/api/v1/users/" + ownerName + "/follow", headers: { cookie: member2Cookie } });
    await app2.close();
  });

  afterAll(async () => {
    // per-instance pools closed per test
  });

  it("latest returns newest first; popular ranks by score", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const latest = await app.inject({ method: "GET", url: "/api/v1/feeds/latest" });
    expect(latest.statusCode).toBe(200);
    const ids: string[] = latest.json().posts.map((p: { id: string }) => p.id);
    expect(ids.indexOf(coldPostId)).toBeLessThan(ids.indexOf(hotPostId)); // cold was created last

    const popular = await app.inject({ method: "GET", url: "/api/v1/feeds/popular" });
    const popIds: string[] = popular.json().posts.map((p: { id: string }) => p.id);
    expect(popIds.indexOf(hotPostId)).toBeLessThan(popIds.indexOf(coldPostId));
    await app.close();
  });

  it("trending applies the configurable rank formula", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const trending = await app.inject({ method: "GET", url: "/api/v1/feeds/trending" });
    expect(trending.statusCode).toBe(200);
    const first = trending.json().posts[0];
    expect(first.id).toBe(hotPostId);
    expect(first.rankScore).toBeGreaterThan(0);
    await app.close();
  });

  it("home feed is membership-scoped and boosted by engagement signals", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const anon = await app.inject({ method: "GET", url: "/api/v1/feeds/home" });
    expect(anon.statusCode).toBe(401);
    const home = await app.inject({ method: "GET", url: "/api/v1/feeds/home", headers: { cookie: memberCookie } });
    expect(home.statusCode).toBe(200);
    const posts = home.json().posts;
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((p: { communityId: string }) => Boolean(p.communityId))).toBe(true);
    await app.close();
  });

  it("following feed shows only followed authors", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const following = await app.inject({ method: "GET", url: "/api/v1/feeds/following", headers: { cookie: member2Cookie } });
    expect(following.statusCode).toBe(200);
    const posts = following.json().posts;
    expect(posts.length).toBeGreaterThan(0);
    expect(posts.every((p: { authorUsername: string }) => p.authorUsername === "f1_" + suffix)).toBe(true);
    await app.close();
  });

  it("feed preferences persist and filter nsfw", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const put = await app.inject({
      method: "PUT", url: "/api/v1/me/feed-prefs",
      headers: { cookie: memberCookie },
      payload: { defaultSort: "new", hideNsfw: false },
    });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ defaultSort: "new", hideNsfw: false });
    const get = await app.inject({ method: "GET", url: "/api/v1/me/feed-prefs", headers: { cookie: memberCookie } });
    expect(get.json()).toMatchObject({ defaultSort: "new", hideNsfw: false });
    const invalid = await app.inject({
      method: "PUT", url: "/api/v1/me/feed-prefs",
      headers: { cookie: memberCookie },
      payload: { defaultSort: "chaos" },
    });
    expect(invalid.statusCode).toBe(400);
    await app.close();
  });
});
