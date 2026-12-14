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
  APP_SECRET: "test-secret-for-phase-20-0123456789",
};
const suffix = randomBytes(4).toString("hex");
let cookie = "";
let clientId = "";
let clientSecret = "";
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
  return { cookie: String(login.headers["set-cookie"]).split(";")[0] ?? "", username };
}

d("OAuth apps (Phase 20)", () => {
  beforeAll(async () => {
    const user = await setupUser("dev");
    cookie = user.cookie;
    const { app } = buildServer(env);
    await app.ready();
    const created = await app.inject({
      method: "POST", url: "/api/v1/me/apps", headers: { cookie },
      payload: { name: "Test App " + suffix, redirectUris: [redirectUri], scopes: ["read", "notifications"] },
    });
    expect(created.statusCode).toBe(201);
    const body = created.json();
    expect(body.clientId).toMatch(/^nume_cid_/);
    expect(body.clientSecret).toMatch(/^nume_csk_/);
    clientId = body.clientId;
    clientSecret = body.clientSecret;
    await app.close();
  });

  it("hides the client secret on subsequent listings", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/me/apps", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const app1 = res.json().apps[0];
    expect(app1.clientId).toBe(clientId);
    expect(JSON.stringify(app1)).not.toContain(clientSecret);
    await app.close();
  });

  it("rejects unregistered redirect URIs at consent", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({
      method: "POST", url: "/api/v1/oauth/authorize", headers: { cookie },
      payload: { clientId, redirectUri: "https://evil.example/cb", scopes: ["read"] },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it("rejects scopes beyond the app registration", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({
      method: "POST", url: "/api/v1/oauth/authorize", headers: { cookie },
      payload: { clientId, redirectUri, scopes: ["read", "write"] },
    });
    expect(res.statusCode).toBe(403);
    await app.close();
  });

  it("completes the authorization-code flow and the token works as a bearer", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const consent = await app.inject({
      method: "POST", url: "/api/v1/oauth/authorize", headers: { cookie },
      payload: { clientId, redirectUri, scopes: ["read"] },
    });
    expect(consent.statusCode).toBe(201);
    const { code } = consent.json();

    const bad = await app.inject({
      method: "POST", url: "/api/v1/oauth/token",
      payload: { grantType: "authorization_code", clientId, clientSecret: "wrong", code, redirectUri },
    });
    expect(bad.statusCode).toBe(401);

    const tokenRes = await app.inject({
      method: "POST", url: "/api/v1/oauth/token",
      payload: { grantType: "authorization_code", clientId, clientSecret, code, redirectUri },
    });
    expect(tokenRes.statusCode).toBe(200);
    const token = tokenRes.json();
    expect(token.accessToken).toMatch(/^nume_oat_/);
    expect(token.tokenType).toBe("Bearer");
    expect(token.scopes).toEqual(["read"]);
    expect(token.expiresIn).toBe(86400);

    const me = await app.inject({ method: "GET", url: "/api/v1/oauth/me", headers: { authorization: "Bearer " + token.accessToken } });
    expect(me.statusCode).toBe(200);
    expect(me.json().scopes).toEqual(["read"]);
    expect(me.json().app.name).toContain("Test App");

    // authorization codes are single-use
    const reuse = await app.inject({
      method: "POST", url: "/api/v1/oauth/token",
      payload: { grantType: "authorization_code", clientId, clientSecret, code, redirectUri },
    });
    expect(reuse.statusCode).toBe(400);
    await app.close();
  });

  it("rejects a forged token", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/oauth/me", headers: { authorization: "Bearer nume_oat_forged" } });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});
