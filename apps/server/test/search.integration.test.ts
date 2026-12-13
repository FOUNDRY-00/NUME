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
  APP_SECRET: "test-secret-for-phase-8-0123456789",
};
const suffix = randomBytes(4).toString("hex");
const pubSlug = "searchpub" + suffix;
const privSlug = "searchpriv" + suffix;
let ownerCookie = "";
let memberCookie = "";
let outsiderCookie = "";
let seekerUsername = "";
let gardeningPostId = "";
let compostPostId = "";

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

d("search & discovery (Phase 8)", () => {
  beforeAll(async () => {
    const owner = await setupUser("s1");
    const member = await setupUser("s2");
    const outsider = await setupUser("s3");
    const seeker = await setupUser("seeker");
    ownerCookie = owner.cookie;
    memberCookie = member.cookie;
    outsiderCookie = outsider.cookie;
    seekerUsername = seeker.username;

    const { app: app2 } = buildServer(env);
    await app2.ready();
    await app2.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: ownerCookie }, payload: { slug: pubSlug, name: "Permaculture Circle " + suffix, description: "Growing things together" } });
    await app2.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: ownerCookie }, payload: { slug: privSlug, name: "Secret Society " + suffix, description: "Hidden plans", visibility: "private" } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + pubSlug + "/join", headers: { cookie: memberCookie } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + privSlug + "/join", headers: { cookie: memberCookie } });
    const p1 = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + pubSlug + "/posts",
      headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Quantum gardening basics", body: "All about quantum gardening and compost." },
    });
    gardeningPostId = p1.json().postId;
    const p2 = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + pubSlug + "/posts",
      headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Compost guide", body: "Composting permaculture waste." },
    });
    compostPostId = p2.json().postId;
    await app2.inject({
      method: "POST", url: "/api/v1/communities/" + privSlug + "/posts",
      headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Quantum secret plans", body: "Hidden quantum agenda." },
    });
    await app2.inject({
      method: "POST", url: "/api/v1/posts/" + gardeningPostId + "/comments",
      headers: { cookie: memberCookie },
      payload: { body: "Quantum compost is essential for soil life." },
    });
    await app2.close();
  });

  it("finds posts by title/body words with a ranked headline", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/search?q=quantum&type=posts" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.query).toBe("quantum");
    expect(body.posts.length).toBe(1); // private-community post hidden from anonymous viewers
    expect(body.posts[0].id).toBe(gardeningPostId);
    expect(body.posts[0].rank).toBeGreaterThan(0);
    expect(String(body.posts[0].headline)).toContain("<mark>");
    await app.close();
  });

  it("shows private-community posts to members only", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const member = await app.inject({ method: "GET", url: "/api/v1/search?q=quantum&type=posts", headers: { cookie: memberCookie } });
    const ids: string[] = member.json().posts.map((p: { id: string }) => p.id);
    expect(ids.length).toBe(2);
    const outsider = await app.inject({ method: "GET", url: "/api/v1/search?q=quantum&type=posts", headers: { cookie: outsiderCookie } });
    expect(outsider.json().posts.length).toBe(1);
    await app.close();
  });

  it("supports sort=new and community/author filters", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const newest = await app.inject({ method: "GET", url: "/api/v1/search?q=compost&type=posts&sort=new&community=" + pubSlug });
    expect(newest.statusCode).toBe(200);
    expect(newest.json().posts[0].id).toBe(compostPostId);
    const byAuthor = await app.inject({ method: "GET", url: "/api/v1/search?q=compost&type=posts&author=s1_" + suffix });
    expect(byAuthor.json().posts.length).toBeGreaterThan(0);
    expect(byAuthor.json().posts.every((p: { authorUsername: string }) => p.authorUsername === "s1_" + suffix)).toBe(true);
    await app.close();
  });

  it("searches comments", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/search?q=compost&type=comments" });
    expect(res.statusCode).toBe(200);
    const comments = res.json().comments;
    expect(comments.length).toBeGreaterThan(0);
    expect(String(comments[0].postTitle)).toContain("Quantum gardening");
    await app.close();
  });

  it("searches communities and users", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const communities = await app.inject({ method: "GET", url: "/api/v1/search?q=permaculture&type=communities" });
    expect(communities.statusCode).toBe(200);
    expect(communities.json().communities.some((c: { slug: string }) => c.slug === pubSlug)).toBe(true);
    const users = await app.inject({ method: "GET", url: "/api/v1/search?q=seeker&type=users" });
    expect(users.statusCode).toBe(200);
    expect(users.json().users.some((u: { username: string }) => u.username === seekerUsername)).toBe(true);
    await app.close();
  });

  it("aggregate search returns all sections at once", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/search?q=compost&type=all" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Array.isArray(body.posts)).toBe(true);
    expect(Array.isArray(body.comments)).toBe(true);
    expect(Array.isArray(body.communities)).toBe(true);
    expect(Array.isArray(body.users)).toBe(true);
    await app.close();
  });

  it("trending topics derive from recent posts", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/search/trending-topics" });
    expect(res.statusCode).toBe(200);
    const topics: Array<{ word: string; count: number }> = res.json().topics;
    expect(Array.isArray(topics)).toBe(true);
    expect(topics.some((t) => t.word === "quantum")).toBe(true);
    expect(topics.every((t) => t.count > 0)).toBe(true);
    await app.close();
  });

  it("related communities respect visibility and shared membership", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const anon = await app.inject({ method: "GET", url: "/api/v1/communities/" + pubSlug + "/related" });
    expect(anon.statusCode).toBe(200);
    expect(anon.json().related.some((c: { slug: string }) => c.slug === privSlug)).toBe(false);
    const member = await app.inject({ method: "GET", url: "/api/v1/communities/" + pubSlug + "/related", headers: { cookie: memberCookie } });
    const slugs: string[] = member.json().related.map((c: { slug: string }) => c.slug);
    expect(slugs).toContain(privSlug);
    const missing = await app.inject({ method: "GET", url: "/api/v1/communities/nosuch" + suffix + "/related" });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it("rejects invalid queries and types", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const noQuery = await app.inject({ method: "GET", url: "/api/v1/search?type=posts" });
    expect(noQuery.statusCode).toBe(400);
    const badType = await app.inject({ method: "GET", url: "/api/v1/search?q=x&type=bogus" });
    expect(badType.statusCode).toBe(400);
    const badSort = await app.inject({ method: "GET", url: "/api/v1/search?q=x&sort=chaos" });
    expect(badSort.statusCode).toBe(400);
    await app.close();
  });
});
