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
  APP_SECRET: "test-secret-for-phase-9-0123456789",
};
const suffix = randomBytes(4).toString("hex");
const modSlug = "modc" + suffix;
let modCookie = "";
let authorCookie = "";
let reporterCookie = "";
let authorUsername = "";
let postId = "";
let reportId = "";
let removeActionId = "";
let banActionId = "";
let authorId = "";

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

d("moderation (Phase 9)", () => {
  beforeAll(async () => {
    const mod = await setupUser("m1");
    const author = await setupUser("a1");
    const reporter = await setupUser("r1");
    modCookie = mod.cookie;
    authorCookie = author.cookie;
    reporterCookie = reporter.cookie;
    authorUsername = author.username;

    const { app: app2 } = buildServer(env);
    await app2.ready();
    await app2.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: modCookie }, payload: { slug: modSlug, name: "Mod Circle " + suffix } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + modSlug + "/join", headers: { cookie: authorCookie } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + modSlug + "/join", headers: { cookie: reporterCookie } });
    const p = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + modSlug + "/posts",
      headers: { cookie: authorCookie },
      payload: { type: "text", title: "Spammy offer", body: "Buy widgets now!" },
    });
    postId = p.json().postId;

    const found = await app2.inject({ method: "GET", url: "/api/v1/search?q=" + authorUsername + "&type=users" });
    authorId = found.json().users.find((u: { username: string }) => u.username === authorUsername).id;
    await app2.close();
  });

  it("members file reports; duplicates are rejected", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({
      method: "POST", url: "/api/v1/reports",
      headers: { cookie: reporterCookie },
      payload: { targetType: "post", targetId: postId, reason: "spam", details: "advertising" },
    });
    expect(res.statusCode).toBe(200);
    reportId = res.json().reportId;
    expect(reportId).toBeTruthy();
    const dup = await app.inject({
      method: "POST", url: "/api/v1/reports",
      headers: { cookie: reporterCookie },
      payload: { targetType: "post", targetId: postId, reason: "spam" },
    });
    expect(dup.statusCode).toBe(409);
    const bad = await app.inject({
      method: "POST", url: "/api/v1/reports",
      headers: { cookie: reporterCookie },
      payload: { targetType: "post", targetId: postId, reason: "vibes" },
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });

  it("only moderators can see the queue and resolve reports", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const denied = await app.inject({ method: "GET", url: "/api/v1/communities/" + modSlug + "/moderation/reports", headers: { cookie: reporterCookie } });
    expect(denied.statusCode).toBe(403);
    const queue = await app.inject({ method: "GET", url: "/api/v1/communities/" + modSlug + "/moderation/reports?status=open", headers: { cookie: modCookie } });
    expect(queue.statusCode).toBe(200);
    expect(queue.json().reports.some((r: { id: string }) => r.id === reportId)).toBe(true);
    const resolve = await app.inject({
      method: "POST", url: "/api/v1/moderation/reports/" + reportId + "/resolve",
      headers: { cookie: modCookie },
      payload: { resolution: "remove_post", note: "advertising" },
    });
    expect(resolve.statusCode).toBe(200);
    removeActionId = resolve.json().actionId;
    expect(removeActionId).toBeTruthy();
    const after = await app.inject({ method: "GET", url: "/api/v1/communities/" + modSlug + "/moderation/reports?status=open", headers: { cookie: modCookie } });
    expect(after.json().reports.some((r: { id: string }) => r.id === reportId)).toBe(false);
    await app.close();
  });

  it("remove_post hides the post from feeds until an appeal overturns it", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const latest1 = await app.inject({ method: "GET", url: "/api/v1/feeds/latest?limit=50" });
    const ids1: string[] = latest1.json().posts.map((p: { id: string }) => p.id);
    expect(ids1).not.toContain(postId);

    const appeal = await app.inject({
      method: "POST", url: "/api/v1/moderation/actions/" + removeActionId + "/appeals",
      headers: { cookie: authorCookie },
      payload: { statement: "This was not an ad, it is a product I make." },
    });
    expect(appeal.statusCode).toBe(200);
    const appealId = appeal.json().appealId;
    const stranger = await app.inject({
      method: "POST", url: "/api/v1/moderation/actions/" + removeActionId + "/appeals",
      headers: { cookie: reporterCookie },
      payload: { statement: "me too" },
    });
    expect(stranger.statusCode).toBe(403);

    const appeals = await app.inject({ method: "GET", url: "/api/v1/communities/" + modSlug + "/moderation/appeals", headers: { cookie: modCookie } });
    expect(appeals.json().appeals.some((a: { id: string }) => a.id === appealId)).toBe(true);
    const decision = await app.inject({
      method: "POST", url: "/api/v1/moderation/appeals/" + appealId + "/decisions",
      headers: { cookie: modCookie },
      payload: { decision: "overturned", note: "fair point" },
    });
    expect(decision.statusCode).toBe(200);
    const latest2 = await app.inject({ method: "GET", url: "/api/v1/feeds/latest?limit=50" });
    const ids2: string[] = latest2.json().posts.map((p: { id: string }) => p.id);
    expect(ids2).toContain(postId);
    await app.close();
  });

  it("ban_user actions are appealable and reversible", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const rep = await app.inject({
      method: "POST", url: "/api/v1/reports",
      headers: { cookie: reporterCookie },
      payload: { targetType: "user", targetId: authorId, community: modSlug, reason: "harassment", details: "dm harassment" },
    });
    expect(rep.statusCode).toBe(200);
    const banReportId = rep.json().reportId;
    const resolve = await app.inject({
      method: "POST", url: "/api/v1/moderation/reports/" + banReportId + "/resolve",
      headers: { cookie: modCookie },
      payload: { resolution: "ban_user", note: "repeated harassment" },
    });
    expect(resolve.statusCode).toBe(200);
    banActionId = resolve.json().actionId;
    expect(banActionId).toBeTruthy();
    const appeal = await app.inject({
      method: "POST", url: "/api/v1/moderation/actions/" + banActionId + "/appeals",
      headers: { cookie: authorCookie },
      payload: { statement: "Wrong person, please review." },
    });
    expect(appeal.statusCode).toBe(200);
    const appealId = appeal.json().appealId;
    const decision = await app.inject({
      method: "POST", url: "/api/v1/moderation/appeals/" + appealId + "/decisions",
      headers: { cookie: modCookie },
      payload: { decision: "overturned" },
    });
    expect(decision.statusCode).toBe(200);
    const reAppeal = await app.inject({
      method: "POST", url: "/api/v1/moderation/actions/" + banActionId + "/appeals",
      headers: { cookie: authorCookie },
      payload: { statement: "again" },
    });
    expect(reAppeal.statusCode).toBe(200); // new appeal allowed after a decision
    await app.close();
  });

  it("actions log is visible to moderators and unknown ids 404", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const actions = await app.inject({ method: "GET", url: "/api/v1/communities/" + modSlug + "/moderation/actions", headers: { cookie: modCookie } });
    expect(actions.statusCode).toBe(200);
    const kinds: string[] = actions.json().actions.map((a: { action: string }) => a.action);
    expect(kinds).toContain("remove_post");
    expect(kinds).toContain("ban_user");
    const missing = await app.inject({
      method: "POST", url: "/api/v1/moderation/reports/00000000-0000-0000-0000-000000000000/resolve",
      headers: { cookie: modCookie },
      payload: { resolution: "dismiss" },
    });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });
});
