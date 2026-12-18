/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, prefer-const */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbPool, runMigrations, allMigrations, type DbPool } from "@nume/core";
import { buildServer } from "../src/main.js";
import { createIdentityService } from "../src/modules/identity/public-api.js";
import { createCommunitiesService } from "../src/modules/communities/public-api.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-4-0123456789",
};

let pool: DbPool;
let identity: ReturnType<typeof createIdentityService>;
let communities: ReturnType<typeof createCommunitiesService>;
const suffix = Math.floor(Date.now() / 1000) + "_" + Math.floor(Math.random() * 1e6);

async function makeUser(name: string): Promise<{ userId: string; username: string; cookie: string; email: string }> {
  const username = name + "_" + suffix;
  const email = username + "@example.com";
  const password = "a-strong-password-123";
  const reg = await identity.register({ email, username, password });
  await pool.query("UPDATE users SET email_verified_at = now() WHERE id = $1", [reg.userId]);
  const { app } = buildServer(env);
  await app.ready();
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: email, password } });
  await app.close();
  expect(login.statusCode).toBe(200);
  const cookie = String(login.headers["set-cookie"]).split(";")[0] ?? "";
  return { userId: reg.userId, username, cookie, email };
}

beforeAll(async () => {
  pool = createDbPool(env.DATABASE_URL);
  await runMigrations(pool, allMigrations);
  identity = createIdentityService(pool, { appSecret: env.APP_SECRET });
  communities = createCommunitiesService(pool);
});

afterAll(async () => {
  await pool.end();
});

d("communities flow (Phase 4)", () => {
  const owner = { userId: "", username: "", cookie: "" };
  const alice = { userId: "", username: "", cookie: "" };
  const bob = { userId: "", username: "", cookie: "" };
  const mallory = { userId: "", username: "", cookie: "" };
  const slug = "test-comm-" + suffix;
  const privateSlug = "priv-comm-" + suffix;

  beforeAll(async () => {
    Object.assign(owner, await makeUser("owner"));
    Object.assign(alice, await makeUser("alice"));
    Object.assign(bob, await makeUser("bob"));
    Object.assign(mallory, await makeUser("mallory"));
  });

  it("creates a community with the creator as owner", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/communities",
      headers: { cookie: owner.cookie },
      payload: { slug, name: "Test Community", description: "Testing", visibility: "public" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ slug, memberCount: 1, visibility: "public" });
    const detail = await app.inject({ method: "GET", url: "/api/v1/communities/" + slug });
    expect(detail.json().viewerRole).toBe("owner");
    await app.close();
  });

  it("rejects duplicate slugs and invalid input", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const dup = await app.inject({
      method: "POST",
      url: "/api/v1/communities",
      headers: { cookie: alice.cookie },
      payload: { slug, name: "Dup" },
    });
    expect(dup.statusCode).toBe(409);
    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/communities",
      headers: { cookie: alice.cookie },
      payload: { slug: "X!", name: "Bad" },
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });

  it("lets users join public communities and tracks membership", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const join = await app.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: alice.cookie } });
    expect(join.statusCode).toBe(200);
    const join2 = await app.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: bob.cookie } });
    expect(join2.statusCode).toBe(200);
    const detail = await app.inject({ method: "GET", url: "/api/v1/communities/" + slug });
    expect(detail.json().memberCount).toBe(3);
    const again = await app.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: alice.cookie } });
    expect(again.statusCode).toBe(409);
    await app.close();
  });

  it("enforces the role hierarchy on moderation actions", async () => {
    const { app } = buildServer(env);
    await app.ready();
    // owner promotes alice to mod
    const promote = await app.inject({
      method: "PATCH",
      url: "/api/v1/communities/" + slug + "/members/" + alice.userId,
      headers: { cookie: owner.cookie },
      payload: { role: "mod" },
    });
    expect(promote.statusCode).toBe(200);

    // alice (mod) cannot promote anyone
    const modPromotes = await app.inject({
      method: "PATCH",
      url: "/api/v1/communities/" + slug + "/members/" + bob.userId,
      headers: { cookie: alice.cookie },
      payload: { role: "admin" },
    });
    expect(modPromotes.statusCode).toBe(403);

    // bob (member) cannot ban anyone
    const memberBans = await app.inject({
      method: "POST",
      url: "/api/v1/communities/" + slug + "/bans",
      headers: { cookie: bob.cookie },
      payload: { userId: alice.userId, reason: "nope" },
    });
    expect(memberBans.statusCode).toBe(403);

    // alice (mod) cannot ban the owner
    const modBansOwner = await app.inject({
      method: "POST",
      url: "/api/v1/communities/" + slug + "/bans",
      headers: { cookie: alice.cookie },
      payload: { userId: owner.userId, reason: "nope" },
    });
    expect(modBansOwner.statusCode).toBe(403);
    await app.close();
  });

  it("bans prevent re-joining and unban restores access", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const ban = await app.inject({
      method: "POST",
      url: "/api/v1/communities/" + slug + "/bans",
      headers: { cookie: owner.cookie },
      payload: { userId: bob.userId, reason: "spam" },
    });
    expect(ban.statusCode).toBe(200);
    const remove = await app.inject({
      method: "DELETE",
      url: "/api/v1/communities/" + slug + "/members/" + bob.userId,
      headers: { cookie: owner.cookie },
    });
    expect(remove.statusCode).toBe(200);
    const rejoin = await app.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: bob.cookie } });
    expect(rejoin.statusCode).toBe(403);
    const unban = await app.inject({
      method: "DELETE",
      url: "/api/v1/communities/" + slug + "/bans/" + bob.userId,
      headers: { cookie: owner.cookie },
    });
    expect(unban.statusCode).toBe(200);
    const rejoin2 = await app.inject({ method: "POST", url: "/api/v1/communities/" + slug + "/join", headers: { cookie: bob.cookie } });
    expect(rejoin2.statusCode).toBe(200);
    await app.close();
  });

  it("hides private communities from non-members (404, no existence leak)", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/communities",
      headers: { cookie: owner.cookie },
      payload: { slug: privateSlug, name: "Private", visibility: "private" },
    });
    expect(create.statusCode).toBe(201);

    const anon = await app.inject({ method: "GET", url: "/api/v1/communities/" + privateSlug });
    expect(anon.statusCode).toBe(404);
    const outsider = await app.inject({ method: "GET", url: "/api/v1/communities/" + privateSlug, headers: { cookie: mallory.cookie } });
    expect(outsider.statusCode).toBe(404);

    const noInvite = await app.inject({ method: "POST", url: "/api/v1/communities/" + privateSlug + "/join", headers: { cookie: mallory.cookie } });
    expect(noInvite.statusCode).toBe(403);

    const invite = await app.inject({
      method: "POST",
      url: "/api/v1/communities/" + privateSlug + "/invitations",
      headers: { cookie: owner.cookie },
      payload: { role: "member" },
    });
    expect(invite.statusCode).toBe(200);
    const { invitationToken } = invite.json();

    const join = await app.inject({
      method: "POST",
      url: "/api/v1/communities/" + privateSlug + "/join",
      headers: { cookie: mallory.cookie },
      payload: { invitationToken },
    });
    expect(join.statusCode).toBe(200);

    // invitation is single-use
    const reuse = await app.inject({
      method: "POST",
      url: "/api/v1/communities/" + privateSlug + "/join",
      headers: { cookie: alice.cookie },
      payload: { invitationToken },
    });
    expect(reuse.statusCode).toBe(403);

    const member = await app.inject({ method: "GET", url: "/api/v1/communities/" + privateSlug, headers: { cookie: mallory.cookie } });
    expect(member.statusCode).toBe(200);
    await app.close();
  });

  it("keeps private communities out of discovery listings", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const list = await app.inject({ method: "GET", url: "/api/v1/communities?q=priv-comm" });
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).not.toContain(privateSlug);
    await app.close();
  });

  it("records an auditable trail for admin actions", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const audit = await app.inject({ method: "GET", url: "/api/v1/communities/" + slug + "/audit", headers: { cookie: owner.cookie } });
    expect(audit.statusCode).toBe(200);
    const actions = audit.json().map((r: any) => r.action);
    expect(actions).toContain("community.created");
    expect(actions).toContain("member.role_changed");
    expect(actions).toContain("member.banned");
    // members cannot read the audit log
    const denied = await app.inject({ method: "GET", url: "/api/v1/communities/" + slug + "/audit", headers: { cookie: bob.cookie } });
    expect(denied.statusCode).toBe(403);
    await app.close();
  });

  it("allows only the owner to archive, then hides the community", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const forbidden = await app.inject({ method: "DELETE", url: "/api/v1/communities/" + slug, headers: { cookie: alice.cookie } });
    expect(forbidden.statusCode).toBe(403);
    const ok = await app.inject({ method: "DELETE", url: "/api/v1/communities/" + slug, headers: { cookie: owner.cookie } });
    expect(ok.statusCode).toBe(200);
    const gone = await app.inject({ method: "GET", url: "/api/v1/communities/" + slug });
    expect(gone.statusCode).toBe(404);
    await app.close();
  });
});
