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
  APP_SECRET: "test-secret-for-phase-24-0123456789",
};
const redirectUri = "https://app.example/callback";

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
  return String(login.headers["set-cookie"]).split(";")[0] ?? "";
}

async function issueToken(cookie: string, scopes: string[]): Promise<string> {
  const { app } = buildServer(env);
  await app.ready();
  const created = await app.inject({
    method: "POST", url: "/api/v1/me/apps", headers: { cookie },
    payload: { name: "Scope App " + scopes.join("-") + " " + suffix, redirectUris: [redirectUri], scopes },
  });
  expect(created.statusCode).toBe(201);
  const { clientId, clientSecret } = created.json();
  const consent = await app.inject({
    method: "POST", url: "/api/v1/oauth/authorize", headers: { cookie },
    payload: { clientId, redirectUri, scopes },
  });
  expect(consent.statusCode).toBe(201);
  const { code } = consent.json();
  const tokenRes = await app.inject({
    method: "POST", url: "/api/v1/oauth/token",
    payload: { grantType: "authorization_code", clientId, clientSecret, code, redirectUri },
  });
  expect(tokenRes.statusCode).toBe(200);
  await app.close();
  return tokenRes.json().accessToken as string;
}

d("API-wide OAuth scope enforcement (Phase 24)", () => {
  let cookie = "";
  let readToken = "";
  let writeToken = "";
  beforeAll(async () => {
    cookie = await setupUser("scope");
    readToken = await issueToken(cookie, ["read"]);
    writeToken = await issueToken(cookie, ["read", "write"]);
  });

  it("allows reads with a read-scoped bearer token", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const me = await app.inject({ method: "GET", url: "/api/v1/me", headers: { authorization: "Bearer " + readToken } });
    expect(me.statusCode).toBe(200);
    expect(me.json().username).toContain("scope_");
    await app.close();
  });

  it("rejects writes with a read-only bearer token (API-wide, not per-endpoint)", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const create = await app.inject({
      method: "POST", url: "/api/v1/communities",
      headers: { authorization: "Bearer " + readToken, "content-type": "application/json" },
      payload: { slug: "scopedeny" + suffix, name: "Scope Deny " + suffix },
    });
    expect(create.statusCode).toBe(403);
    const del = await app.inject({
      method: "DELETE", url: "/api/v1/me/avatar",
      headers: { authorization: "Bearer " + readToken },
    });
    expect(del.statusCode).toBe(403);
    await app.close();
  });

  it("allows writes with a write-scoped bearer token", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const create = await app.inject({
      method: "POST", url: "/api/v1/communities",
      headers: { authorization: "Bearer " + writeToken, "content-type": "application/json" },
      payload: { slug: "scopeok" + suffix, name: "Scope OK " + suffix },
    });
    expect(create.statusCode).toBe(201);
    const list = await app.inject({
      method: "GET", url: "/api/v1/communities",
      headers: { authorization: "Bearer " + writeToken },
    });
    expect(list.statusCode).toBe(200);
    await app.close();
  });

  it("leaves session-cookie and anonymous traffic unaffected", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const me = await app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    const publicTimeline = await app.inject({ method: "GET", url: "/api/v1/feeds/latest" });
    expect([200, 404]).toContain(publicTimeline.statusCode);
    await app.close();
  });
});
