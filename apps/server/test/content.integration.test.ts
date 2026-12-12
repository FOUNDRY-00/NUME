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
  APP_SECRET: "test-secret-for-phase-5-0123456789",
};
const unique = () => randomBytes(4).toString("hex");

d("content & discussion flow (Phase 5)", () => {
  const suffix = unique();
  const users: { username: string; email: string; password: string; cookie: string }[] = [];
  let postId = "";
  let pollId = "";
  let commentId = "";
  let replyId = "";
  const slug = "tech" + suffix;

  async function newUser(index: number) {
    const { app } = buildServer(env);
    await app.ready();
    const username = "u" + index + "_" + suffix;
    const email = username + "@example.com";
    const password = "correct-horse-battery";
    const reg = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email, username, password },
    });
    expect(reg.statusCode).toBe(201);
    const { verificationToken } = reg.json();
    await app.inject({ method: "GET", url: "/api/v1/auth/verify-email?token=" + encodeURIComponent(verificationToken) });
    const login = await app.inject({
      method: "POST", url: "/api/v1/auth/login", payload: { identifier: email, password },
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0] ?? "";
    await app.close();
    users.push({ username, email, password, cookie });
    return cookie;
  }

  beforeAll(async () => {
    const { app } = buildServer(env);
    await app.ready();
    await app.close();
  });

  afterAll(async () => {
    // per-instance pools are closed after each test
  });

  it("sets up an owner and a member", async () => {
    await newUser(1);
    await newUser(2);
    expect(users.length).toBe(2);
  });

  it("creates a community and posts content", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const owner = users[0]!;
    const member = users[1]!;
    const community = await app.inject({
      method: "POST", url: "/api/v1/communities",
      headers: { cookie: owner.cookie },
      payload: { slug, name: "Tech Talk " + suffix, visibility: "public" },
    });
    expect(community.statusCode).toBe(201);
    const join = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/join",
      headers: { cookie: member.cookie },
    });
    expect([200, 201]).toContain(join.statusCode);

    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: owner.cookie },
      payload: { type: "text", title: "What is the future of AI?", body: "Discuss." },
    });
    expect(post.statusCode).toBe(201);
    postId = post.json().postId;
    expect(postId).toBeTruthy();

    const detail = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ title: "What is the future of AI?", status: "published" });

    const list = await app.inject({ method: "GET", url: "/api/v1/communities/" + slug + "/posts" });
    expect(list.statusCode).toBe(200);
    expect(list.json().posts.length).toBe(1);
    await app.close();
  });

  it("supports nested comments, edits and tombstones", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const member = users[1]!;
    const owner = users[0]!;
    const c1 = await app.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/comments",
      headers: { cookie: member.cookie },
      payload: { body: "Great question, @" + owner.username + "!" },
    });
    expect(c1.statusCode).toBe(201);
    commentId = c1.json().commentId;
    expect(c1.json().depth).toBe(0);

    const reply = await app.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/comments",
      headers: { cookie: owner.cookie },
      payload: { body: "Thanks for the reply", parentId: commentId },
    });
    expect(reply.statusCode).toBe(201);
    replyId = reply.json().commentId;
    expect(reply.json().depth).toBe(1);

    const edit = await app.inject({
      method: "PATCH", url: "/api/v1/comments/" + commentId,
      headers: { cookie: member.cookie },
      payload: { body: "Edited: still a great question" },
    });
    expect(edit.statusCode).toBe(200);

    const list = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId + "/comments" });
    expect(list.statusCode).toBe(200);
    const json = list.json();
    expect(json.comments.length).toBe(2);
    expect(json.comments[0].status).toBe("edited");

    const del = await app.inject({
      method: "DELETE", url: "/api/v1/comments/" + replyId,
      headers: { cookie: owner.cookie },
    });
    expect(del.statusCode).toBe(200);
    const after = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId + "/comments" });
    const tombstone = after.json().comments.find((c: { id: string }) => c.id === replyId);
    expect(tombstone.body).toBe("[deleted]");
    await app.close();
  });

  it("enforces thread locking by moderators", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const owner = users[0]!;
    const member = users[1]!;
    const lock = await app.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/lock",
      headers: { cookie: owner.cookie },
    });
    expect(lock.statusCode).toBe(200);
    const blocked = await app.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/comments",
      headers: { cookie: member.cookie },
      payload: { body: "too late" },
    });
    expect(blocked.statusCode).toBe(409);
    const unlock = await app.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/unlock",
      headers: { cookie: owner.cookie },
    });
    expect(unlock.statusCode).toBe(200);
    await app.close();
  });

  it("runs poll posts with one-vote-per-user", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const owner = users[0]!;
    const member = users[1]!;
    const create = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: owner.cookie },
      payload: { type: "poll", title: "Best backend?", pollOptions: ["Node", "Rust", "Go"] },
    });
    expect(create.statusCode).toBe(201);
    pollId = create.json().postId;
    const detail = await app.inject({ method: "GET", url: "/api/v1/posts/" + pollId });
    const options = detail.json().poll.options;
    expect(options.length).toBe(3);
    const optionId = options[0].id;

    const vote1 = await app.inject({
      method: "POST", url: "/api/v1/posts/" + pollId + "/poll/vote",
      headers: { cookie: member.cookie },
      payload: { optionId },
    });
    expect(vote1.statusCode).toBe(200);
    expect(vote1.json().viewerChoice).toBe(optionId);

    // changing the vote updates in place (unique per user)
    const option2 = options[1].id;
    const vote2 = await app.inject({
      method: "POST", url: "/api/v1/posts/" + pollId + "/poll/vote",
      headers: { cookie: member.cookie },
      payload: { optionId: option2 },
    });
    expect(vote2.statusCode).toBe(200);
    const counts = vote2.json().options;
    expect(counts.find((o: { id: string }) => o.id === option2).votes).toBe(1);
    expect(counts.find((o: { id: string }) => o.id === optionId).votes).toBe(0);
    await app.close();
  });

  it("keeps drafts private and private communities hidden", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const owner = users[0]!;
    const member = users[1]!;
    const draft = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: owner.cookie },
      payload: { type: "text", title: "Draft post", body: "WIP", status: "draft" },
    });
    const draftId = draft.json().postId;
    const asAuthor = await app.inject({ method: "GET", url: "/api/v1/posts/" + draftId, headers: { cookie: owner.cookie } });
    expect(asAuthor.statusCode).toBe(200);
    const asOther = await app.inject({ method: "GET", url: "/api/v1/posts/" + draftId, headers: { cookie: member.cookie } });
    expect(asOther.statusCode).toBe(404);

    const privSlug = "secret" + suffix;
    await app.inject({
      method: "POST", url: "/api/v1/communities",
      headers: { cookie: owner.cookie },
      payload: { slug: privSlug, name: "Secret", visibility: "private" },
    });
    const hiddenPost = await app.inject({
      method: "POST", url: "/api/v1/communities/" + privSlug + "/posts",
      headers: { cookie: owner.cookie },
      payload: { type: "text", title: "Members only", body: "secret" },
    });
    const hiddenId = hiddenPost.json().postId;
    const outsider = await app.inject({ method: "GET", url: "/api/v1/posts/" + hiddenId, headers: { cookie: member.cookie } });
    expect(outsider.statusCode).toBe(404); // T11: private content is not revealed
    const outsiderList = await app.inject({ method: "GET", url: "/api/v1/communities/" + privSlug + "/posts" });
    expect(outsiderList.statusCode).toBe(404);
    await app.close();
  });
});
