/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const */
import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createEmbeddingHandlers } from "../../worker/src/embeddings.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-19-0123456789",
};
const suffix = randomBytes(4).toString("hex");
const pubSlug = "sempub" + suffix;
const privSlug = "sempriv" + suffix;
let ownerCookie = "";
let postId = "";
let privatePostId = "";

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

d("semantic search (Phase 19)", () => {
  beforeAll(async () => {
    const owner = await setupUser("sem1");
    ownerCookie = owner.cookie;
    const { app, pool } = buildServer(env);
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: ownerCookie }, payload: { slug: pubSlug, name: "Vector Valley " + suffix, description: "Embeddings talk" } });
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: ownerCookie }, payload: { slug: privSlug, name: "Hidden Vectors " + suffix, description: "secret plans", visibility: "private" } });
    const p1 = await app.inject({
      method: "POST", url: "/api/v1/communities/" + pubSlug + "/posts", headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Quantum gardening basics", body: "All about quantum gardening and compost." },
    });
    postId = p1.json().postId;
    const p2 = await app.inject({
      method: "POST", url: "/api/v1/communities/" + privSlug + "/posts", headers: { cookie: ownerCookie },
      payload: { type: "text", title: "Secret quantum plans", body: "Hidden agenda for the vector society." },
    });
    privatePostId = p2.json().postId;
    // Index both posts through the worker handler (outbox events were enqueued on create).
    const handlers = createEmbeddingHandlers(pool);
    await handlers["post.created"]({ id: "e1", topic: "post.created", payload: { postId }, createdAt: new Date() });
    await handlers["post.created"]({ id: "e2", topic: "post.created", payload: { postId: privatePostId }, createdAt: new Date() });
    await app.close();
  });

  it("indexes posts into post_embeddings with a model tag", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    const res = await pool.query("SELECT model FROM post_embeddings WHERE post_id = $1", [postId]);
    expect(res.rows.length).toBe(1);
    expect(res.rows[0].model).toBe("nume-hash-1");
    await app.close();
  });

  it("blends full-text and vector candidates in hybrid mode", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/search?q=quantum%20gardening&type=posts&mode=hybrid" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.mode).toBe("hybrid");
    const ids: string[] = body.posts.map((p: { id: string }) => p.id);
    expect(ids).toContain(postId);
    // Private-community post stays hidden from anonymous viewers in BOTH lists.
    expect(ids).not.toContain(privatePostId);
    expect(body.posts[0].fusedRank).toBeGreaterThan(0);
    await app.close();
  });

  it("reports vector similarity for indexed posts", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/search?q=gardening%20compost&type=posts&mode=hybrid" });
    const hit = res.json().posts.find((p: { id: string }) => p.id === postId);
    expect(hit).toBeTruthy();
    expect(hit.similarity).not.toBeNull();
    expect(Number(hit.similarity)).toBeGreaterThan(0);
    await app.close();
  });

  it("removes the embedding when a post leaves published state", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    await pool.query("UPDATE posts SET status = 'removed' WHERE id = $1", [postId]);
    const handlers = createEmbeddingHandlers(pool);
    await handlers["post.updated"]({ id: "e3", topic: "post.updated", payload: { postId }, createdAt: new Date() });
    let gone = await pool.query("SELECT 1 FROM post_embeddings WHERE post_id = $1", [postId]);
    expect(gone.rows.length).toBe(0);
    await pool.query("UPDATE posts SET status = 'published' WHERE id = $1", [postId]);
    await handlers["post.updated"]({ id: "e4", topic: "post.updated", payload: { postId }, createdAt: new Date() });
    const back = await pool.query("SELECT 1 FROM post_embeddings WHERE post_id = $1", [postId]);
    expect(back.rows.length).toBe(1);
    await app.close();
  });
});
