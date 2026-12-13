import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { createOutboxDispatcher, createDbPool, type DbPool } from "@nume/core";
import { buildServer } from "../../server/src/main.js";
import { createNotificationHandlers } from "../src/notifications.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-10-worker-0123456789",
};
const suffix = randomBytes(4).toString("hex");
const slug = "notifc" + suffix;
let modCookie = "";
let authorCookie = "";
let memberCookie = "";
let modUsername = "";
let authorUsername = "";
let postId = "";
let pool: DbPool | null = null;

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

async function dispatchOutbox(): Promise<void> {
  const db = pool as DbPool;
  const dispatch = createOutboxDispatcher(createNotificationHandlers(db));
  for (let i = 0; i < 5; i += 1) {
    const handled = await dispatch(db, 50);
    if (handled === 0) break;
  }
}

d("notification projection (Phase 10, worker)", () => {
  beforeAll(async () => {
    pool = createDbPool(env.DATABASE_URL);
    const mod = await setupUser("wm1");
    const author = await setupUser("wa1");
    const member = await setupUser("wr1");
    modCookie = mod.cookie;
    authorCookie = author.cookie;
    memberCookie = member.cookie;
    modUsername = mod.username;
    authorUsername = author.username;

    const { app: app2 } = buildServer(env);
    await app2.ready();
    await app2.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: modCookie }, payload: { slug, name: "Notif Circle " + suffix } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: authorCookie } });
    await app2.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: memberCookie } });
    const p = await app2.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: authorCookie },
      payload: { type: "text", title: "Notification bait", body: "hello world" },
    });
    postId = p.json().postId;

    await app2.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/comments",
      headers: { cookie: memberCookie },
      payload: { body: "hey @" + modUsername + " take a look" },
    });
    const comments = await app2.inject({ method: "GET", url: "/api/v1/posts/" + postId + "/comments" });
    const raw = JSON.stringify(comments.json());
    const match = raw.match(/"id"\s*:\s*"([0-9a-f-]{36})"/i);
    const topCommentId = match && match[1] ? match[1] : null;
    expect(topCommentId).toBeTruthy();
    await app2.inject({
      method: "POST", url: "/api/v1/posts/" + postId + "/comments",
      headers: { cookie: authorCookie },
      payload: { body: "thanks for the ping", parentId: topCommentId },
    });
    await app2.inject({ method: "POST", url: "/api/v1/users/" + authorUsername + "/follow", headers: { cookie: memberCookie } });
    const rep = await app2.inject({
      method: "POST", url: "/api/v1/reports",
      headers: { cookie: memberCookie },
      payload: { targetType: "post", targetId: postId, reason: "other", details: "test" },
    });
    const reportId = rep.json().reportId;
    const resolved = await app2.inject({
      method: "POST", url: "/api/v1/moderation/reports/" + reportId + "/resolve",
      headers: { cookie: modCookie },
      payload: { resolution: "remove_post", note: "test removal" },
    });
    const actionId = resolved.json().actionId;
    const appeal = await app2.inject({
      method: "POST", url: "/api/v1/moderation/actions/" + actionId + "/appeals",
      headers: { cookie: authorCookie },
      payload: { statement: "please restore" },
    });
    const appealId = appeal.json().appealId;
    await app2.inject({
      method: "POST", url: "/api/v1/moderation/appeals/" + appealId + "/decisions",
      headers: { cookie: modCookie },
      payload: { decision: "overturned" },
    });
    await app2.close();
  });

  it("projects outbox events into notification rows", async () => {
    await dispatchOutbox();
    const { app } = buildServer(env);
    await app.ready();
    const modList = await app.inject({ method: "GET", url: "/api/v1/me/notifications", headers: { cookie: modCookie } });
    const modTypes: string[] = modList.json().notifications.map((n: { type: string }) => n.type);
    expect(modTypes).toContain("mention");

    const memberList = await app.inject({ method: "GET", url: "/api/v1/me/notifications", headers: { cookie: memberCookie } });
    const memberTypes: string[] = memberList.json().notifications.map((n: { type: string }) => n.type);
    expect(memberTypes).toContain("reply");

    const authorList = await app.inject({ method: "GET", url: "/api/v1/me/notifications", headers: { cookie: authorCookie } });
    const authorBody = authorList.json();
    const authorTypes: string[] = authorBody.notifications.map((n: { type: string }) => n.type);
    expect(authorTypes).toContain("follow");
    expect(authorTypes).toContain("moderation_action");
    expect(authorTypes).toContain("appeal_decided");
    expect(authorBody.notifications.every((n: { actorUsername: string | null }) => n.actorUsername !== authorUsername)).toBe(true);

    const count = await app.inject({ method: "GET", url: "/api/v1/me/notifications/unread-count", headers: { cookie: authorCookie } });
    expect(Number(count.json().unread)).toBeGreaterThanOrEqual(3);
    await app.close();
  });

  it("respects read state and per-user preferences", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const before = await app.inject({ method: "GET", url: "/api/v1/me/notifications/unread-count", headers: { cookie: authorCookie } });
    const beforeCount = Number(before.json().unread);

    const list = await app.inject({ method: "GET", url: "/api/v1/me/notifications?unread=true", headers: { cookie: authorCookie } });
    const first = list.json().notifications[0] as { id: string } | undefined;
    expect(first).toBeTruthy();
    const mark = await app.inject({
      method: "POST", url: "/api/v1/me/notifications/read",
      headers: { cookie: authorCookie },
      payload: { ids: [(first as { id: string }).id] },
    });
    expect(mark.json().marked).toBe(1);
    const after = await app.inject({ method: "GET", url: "/api/v1/me/notifications/unread-count", headers: { cookie: authorCookie } });
    expect(Number(after.json().unread)).toBe(beforeCount - 1);

    const put = await app.inject({ method: "PUT", url: "/api/v1/me/notification-prefs", headers: { cookie: authorCookie }, payload: { follows: false } });
    expect(put.statusCode).toBe(200);
    await app.inject({ method: "DELETE", url: "/api/v1/users/" + authorUsername + "/follow", headers: { cookie: memberCookie } });
    await app.inject({ method: "POST", url: "/api/v1/users/" + authorUsername + "/follow", headers: { cookie: memberCookie } });
    await dispatchOutbox();
    const unreadOnly = await app.inject({ method: "GET", url: "/api/v1/me/notifications?unread=true&limit=50", headers: { cookie: authorCookie } });
    const followUnread = unreadOnly.json().notifications.filter((n: { type: string }) => n.type === "follow");
    expect(followUnread.length).toBe(0);
    await app.close();
  });
});
