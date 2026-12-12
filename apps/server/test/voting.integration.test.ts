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
  APP_SECRET: "test-secret-for-phase-6-0123456789",
};
const suffix = randomBytes(4).toString("hex");
const slug = "vote" + suffix;
let ownerCookie = "";
let memberCookie = "";
let memberUsername = "";
let postId = "";
let commentId = "";

async function setupUser(index: number) {
  const { app } = buildServer(env);
  await app.ready();
  const username = "v" + index + "_" + suffix;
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

d("voting (Phase 6)", () => {
  beforeAll(async () => {
    const { app } = buildServer(env);
    await app.ready();
    await app.close();
    const owner = await setupUser(1);
    const member = await setupUser(2);
    ownerCookie = owner.cookie;
    memberCookie = member.cookie;
    memberUsername = member.username;
  });

  afterAll(async () => {
    // per-instance pools closed per test
  });

  it("creates a community, a post and a comment to vote on", async () => {
    const { app } = buildServer(env);
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: ownerCookie }, payload: { slug, name: "Voting " + suffix } });
    await app.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: memberCookie } });
    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Vote on me", body: "body" },
    });
    postId = post.json().postId;
    const comment = await app.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/comments",
      headers: { cookie: memberCookie },
      payload: { body: "comment to vote on" },
    });
    commentId = comment.json().commentId;
    expect(postId && commentId).toBeTruthy();
    await app.close();
  });

  it("casts, changes and retracts a post vote with accurate scores", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const up = await app.inject({ method: "POST", url: "/api/v1/posts/" + postId + "/vote", headers: { cookie: memberCookie }, payload: { value: 1 } });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ value: 1, score: 1 });

    const mine = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId + "/vote", headers: { cookie: memberCookie } });
    expect(mine.json()).toMatchObject({ value: 1, score: 1 });

    const change = await app.inject({ method: "POST", url: "/api/v1/posts/" + postId + "/vote", headers: { cookie: memberCookie }, payload: { value: -1 } });
    expect(change.json()).toMatchObject({ value: -1, score: -1 });

    const retract = await app.inject({ method: "POST", url: "/api/v1/posts/" + postId + "/vote", headers: { cookie: memberCookie }, payload: { value: 0 } });
    expect(retract.json()).toMatchObject({ value: 0, score: 0 });
    await app.close();
  });

  it("keeps multiple votes independent and updates comment scores", async () => {
    const { app } = buildServer(env);
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/comments/" + commentId + "/vote", headers: { cookie: ownerCookie }, payload: { value: 1 } });
    const member = await app.inject({ method: "POST", url: "/api/v1/comments/" + commentId + "/vote", headers: { cookie: memberCookie }, payload: { value: 1 } });
    expect(member.json()).toMatchObject({ value: 1, score: 2 });

    const list = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId + "/comments" });
    const target = list.json().comments.find((c: { id: string }) => c.id === commentId);
    expect(target.score).toBe(2);
    await app.close();
  });

  it("moves contribution score to the target author (ledger-driven)", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    // member upvotes the owner's post: owner gains +1
    await app.inject({ method: "POST", url: "/api/v1/posts/" + postId + "/vote", headers: { cookie: memberCookie }, payload: { value: 1 } });
    const res = await pool.query<{ username: string; score: string }>(
      "SELECT u.username, p.contribution_score::text AS score FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.username = $1",
      [memberUsername.replace(/v2/, "v1")],
    );
    const ownerName = res.rows[0]?.username;
    expect(ownerName).toBeTruthy();
    const ownerRes = await pool.query<{ score: string }>(
      "SELECT p.contribution_score::text AS score FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.username = $1",
      [ownerName],
    );
    // owner authored 1 post (upvoted +1) and 1 comment (not voted) → at least 1
    expect(Number(ownerRes.rows[0]?.score)).toBeGreaterThanOrEqual(1);
    await app.close();
  });

  it("respects per-community downvote policy", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const patch = await app.inject({
      method: "PATCH", url: "/api/v1/communities/" + slug,
      headers: { cookie: ownerCookie },
      payload: { settings: { voting: { allowDownvotes: false } } },
    });
    expect([200, 204]).toContain(patch.statusCode);
    const down = await app.inject({ method: "POST", url: "/api/v1/posts/" + postId + "/vote", headers: { cookie: memberCookie }, payload: { value: -1 } });
    expect(down.statusCode).toBe(403);
    await app.close();
  });

  it("records every action in the integrity ledger", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    const events = await pool.query<{ action: string; new_value: number | null }>(
      "SELECT action, new_value FROM vote_events WHERE target = 'post' AND target_id = $1 ORDER BY created_at",
      [postId],
    );
    const actions = events.rows.map((r) => r.action);
    expect(actions).toContain("cast");
    expect(actions).toContain("change");
    expect(actions).toContain("retract");
    await app.close();
  });
});
