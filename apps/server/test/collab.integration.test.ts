import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-25-0123456789",
};

async function setupUserAndPost(prefix: string) {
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
  const cookie = String(login.headers["set-cookie"]).split(";")[0] ?? "";
  const slug = "collab" + suffix;
  await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie }, payload: { slug, name: "Collab " + suffix } });
  const post = await app.inject({
    method: "POST", url: "/api/v1/communities/" + slug + "/posts", headers: { cookie },
    payload: { type: "text", title: "Draft holder", body: "seed" },
  });
  expect(post.statusCode).toBe(201);
  await app.close();
  return { cookie, username, postId: post.json().postId as string };
}

d("CRDT collaborative drafts (Phase 25)", () => {
  let cookie = "";
  let otherCookie = "";
  let postId = "";
  beforeAll(async () => {
    const mine = await setupUserAndPost("col");
    cookie = mine.cookie;
    postId = mine.postId;
    const other = await setupUserAndPost("colx");
    otherCookie = other.cookie;
  });

  it("converges concurrent edits to the same winning register", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const url = "/api/v1/posts/" + postId + "/draft";
    const first = await app.inject({
      method: "PUT", url, headers: { cookie }, payload: { value: "draft from laptop", replicaId: "laptop", lamport: 1, timestampMs: 100 },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().accepted).toBe(true);
    // A stale replay from another replica loses.
    const stale = await app.inject({
      method: "PUT", url, headers: { cookie }, payload: { value: "old edit", replicaId: "phone", lamport: 1, timestampMs: 50 },
    });
    expect(stale.json().accepted).toBe(false);
    expect(stale.json().value).toBe("draft from laptop");
    // A higher lamport wins no matter which replica sends it.
    const newer = await app.inject({
      method: "PUT", url, headers: { cookie }, payload: { value: "draft from phone", replicaId: "phone", lamport: 2, timestampMs: 300 },
    });
    expect(newer.json().accepted).toBe(true);
    expect(newer.json().value).toBe("draft from phone");
    const read = await app.inject({ method: "GET", url, headers: { cookie } });
    expect(read.json().value).toBe("draft from phone");
    expect(read.json().lamport).toBe(2);
    await app.close();
  });

  it("enforces authorship and validates input", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const denied = await app.inject({
      method: "PUT", url: "/api/v1/posts/" + postId + "/draft", headers: { cookie: otherCookie },
      payload: { value: "hijack", replicaId: "evil", lamport: 9 },
    });
    expect(denied.statusCode).toBe(403);
    const noReplica = await app.inject({
      method: "PUT", url: "/api/v1/posts/" + postId + "/draft", headers: { cookie },
      payload: { value: "x", lamport: 1 },
    });
    expect(noReplica.statusCode).toBe(400);
    const badLamport = await app.inject({
      method: "PUT", url: "/api/v1/posts/" + postId + "/draft", headers: { cookie },
      payload: { value: "x", replicaId: "laptop", lamport: 0 },
    });
    expect(badLamport.statusCode).toBe(400);
    const fresh = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId + "/draft?field=summary", headers: { cookie } });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().lamport).toBe(0);
    await app.close();
  });
});
