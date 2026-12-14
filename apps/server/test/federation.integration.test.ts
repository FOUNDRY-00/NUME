import { beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createFederationService } from "../src/modules/federation/public-api.js";
import { signHttpRequest, verifyHttpRequest } from "@nume/core";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const BASE = "https://nume.test";
const baseEnv = () => ({
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-22-0123456789",
  PUBLIC_BASE_URL: BASE,
  MEDIA_ROOT: "/tmp/nume-fed-" + suffix,
});

const remote = generateKeyPairSync("rsa", { modulusLength: 2048 });
const remotePriv = remote.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const remotePub = remote.publicKey.export({ type: "spki", format: "pem" }).toString();
const remoteUri = "https://remote.example/users/bot";

async function setupUser(prefix: string) {
  const env = baseEnv();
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

async function enableFederation(pool: NonNullable<ReturnType<typeof buildServer>["pool"]>) {
  await pool.query("UPDATE platform_config SET value = 'true'::jsonb WHERE key = 'federation_enabled'");
}

d("federation spike (Phase 22)", () => {
  let cookie = "";
  let username = "";
  beforeAll(async () => {
    const u = await setupUser("fed");
    cookie = u.cookie;
    username = u.username;
  });

  it("keeps federation dark until enabled", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const wf = await app.inject({ method: "GET", url: "/.well-known/webfinger?resource=acct:" + username + "@nume.test" });
    expect(wf.statusCode).toBe(404);
    const inbox = await app.inject({
      method: "POST", url: "/api/v1/ap/users/" + username + "/inbox",
      headers: { "content-type": "application/activity+json" }, payload: "{}",
    });
    expect(inbox.statusCode).toBe(403);
    const followApi = await app.inject({ method: "POST", url: "/api/v1/me/federation/follow", headers: { cookie }, payload: { actorUri: remoteUri } });
    expect(followApi.statusCode).toBe(403);
    await enableFederation(pool!);
    await app.close();
  });

  it("serves webfinger, actor and outbox once enabled", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await enableFederation(pool!);
    const wf = await app.inject({ method: "GET", url: "/.well-known/webfinger?resource=acct:" + username + "@nume.test" });
    expect(wf.statusCode).toBe(200);
    expect(wf.headers["content-type"]).toContain("application/jrd+json");
    expect(wf.json().subject).toBe("acct:" + username + "@nume.test");
    expect(wf.json().links[0].href).toBe(BASE + "/api/v1/ap/users/" + username);
    const ghost = await app.inject({ method: "GET", url: "/.well-known/webfinger?resource=acct:nobody@nume.test" });
    expect(ghost.statusCode).toBe(404);
    const foreign = await app.inject({ method: "GET", url: "/.well-known/webfinger?resource=acct:" + username + "@other.example" });
    expect(foreign.statusCode).toBe(404);
    const actor = await app.inject({ method: "GET", url: "/api/v1/ap/users/" + username });
    expect(actor.statusCode).toBe(200);
    expect(actor.headers["content-type"]).toContain("application/activity+json");
    expect(actor.json().publicKey.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    expect(actor.json().inbox).toBe(BASE + "/api/v1/ap/users/" + username + "/inbox");
    const outbox = await app.inject({ method: "GET", url: "/api/v1/ap/users/" + username + "/outbox" });
    expect(outbox.statusCode).toBe(200);
    expect(outbox.json().totalItems).toBe(0);
    await app.close();
  });

  it("rejects unsigned inbox deliveries when signatures are required", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await enableFederation(pool!);
    const res = await app.inject({
      method: "POST", url: "/api/v1/ap/users/" + username + "/inbox",
      headers: { "content-type": "application/activity+json" }, payload: "{}",
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it("accepts signed Follow deliveries, journals them, and deduplicates replays", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await enableFederation(pool!);
    await pool.query(
      "INSERT INTO remote_actors (uri, handle, domain, inbox_url, public_key_pem) VALUES ($1, $2, $3, $4, $5) " +
        "ON CONFLICT (uri) DO UPDATE SET public_key_pem = EXCLUDED.public_key_pem",
      [remoteUri, "bot@remote.example", "remote.example", "https://remote.example/inbox", remotePub],
    );
    const localActor = BASE + "/api/v1/ap/users/" + username;
    const follow = JSON.stringify({
      "@context": "https://www.w3.org/ns/activitystreams",
      id: remoteUri + "/follows/" + suffix,
      type: "Follow",
      actor: remoteUri,
      object: localActor,
    });
    const signed = signHttpRequest({ method: "POST", url: BASE + "/api/v1/ap/users/" + username + "/inbox", body: follow, keyId: remoteUri + "#main-key", privateKeyPem: remotePriv });
    const res = await app.inject({
      method: "POST", url: "/api/v1/ap/users/" + username + "/inbox",
      headers: { ...signed, "content-type": "application/activity+json" }, payload: follow,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().duplicate).toBe(false);
    expect(res.json().handled).toBe(true);
    const replay = await app.inject({
      method: "POST", url: "/api/v1/ap/users/" + username + "/inbox",
      headers: { ...signed, "content-type": "application/activity+json" }, payload: follow,
    });
    expect(replay.statusCode).toBe(202);
    expect(replay.json().duplicate).toBe(true);
    const rows = await pool.query("SELECT direction, status, actor_uri FROM federation_follows WHERE actor_uri = $1", [remoteUri]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].direction).toBe("inbound");
    expect(rows.rows[0].status).toBe("accepted");
    const journal = await pool.query("SELECT count(*)::int AS n FROM federation_inbox WHERE actor_uri = $1", [remoteUri]);
    expect(journal.rows[0].n).toBe(1);
    await app.close();
  });

  it("rejects forged actors and bad signatures", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await enableFederation(pool!);
    const localActor = BASE + "/api/v1/ap/users/" + username;
    const forgedActor = JSON.stringify({
      "@context": "https://www.w3.org/ns/activitystreams", id: remoteUri + "/forged/" + suffix, type: "Follow",
      actor: "https://evil.example/users/x", object: localActor,
    });
    const signedForged = signHttpRequest({ method: "POST", url: BASE + "/api/v1/ap/users/" + username + "/inbox", body: forgedActor, keyId: remoteUri + "#main-key", privateKeyPem: remotePriv });
    const forgedRes = await app.inject({
      method: "POST", url: "/api/v1/ap/users/" + username + "/inbox",
      headers: { ...signedForged, "content-type": "application/activity+json" }, payload: forgedActor,
    });
    expect(forgedRes.statusCode).toBe(409);
    const real = JSON.stringify({
      "@context": "https://www.w3.org/ns/activitystreams", id: remoteUri + "/tampered/" + suffix, type: "Follow",
      actor: remoteUri, object: localActor,
    });
    const signedReal = signHttpRequest({ method: "POST", url: BASE + "/api/v1/ap/users/" + username + "/inbox", body: real, keyId: remoteUri + "#main-key", privateKeyPem: remotePriv });
    const tamperedRes = await app.inject({
      method: "POST", url: "/api/v1/ap/users/" + username + "/inbox",
      headers: { ...signedReal, "content-type": "application/activity+json" }, payload: real + " ",
    });
    expect(tamperedRes.statusCode).toBe(401);
    await app.close();
  });

  it("signs outbound follows, records them pending, and accepts the reply", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await enableFederation(pool!);
    const meRow = await pool.query("SELECT id FROM users WHERE username = $1", [username]);
    const userId = meRow.rows[0].id;
    const sent: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const service = createFederationService(pool, {
      publicBaseUrl: BASE,
      fetchDoc: async (url) =>
        url === remoteUri
          ? { id: remoteUri, type: "Person", inbox: "https://remote.example/inbox", publicKey: { id: remoteUri + "#main-key", publicKeyPem: remotePub } }
          : null,
      postJson: async (url, body, headers) => {
        sent.push({ url, body, headers });
        return { ok: true, status: 202 };
      },
    });
    const out = await service.followRemote(userId, remoteUri);
    expect(out.delivered).toBe(true);
    expect(out.status).toBe("pending");
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://remote.example/inbox");
    const keyRow = await pool.query("SELECT public_key_pem FROM actor_keys WHERE user_id = $1", [userId]);
    const verdict = verifyHttpRequest({ method: "POST", path: "/inbox", headers: sent[0].headers, body: sent[0].body, publicKeyPem: keyRow.rows[0].public_key_pem });
    expect(verdict.valid).toBe(true);
    const followRow = await pool.query("SELECT status FROM federation_follows WHERE user_id = $1 AND direction = 'outbound'", [userId]);
    expect(followRow.rows[0].status).toBe("pending");
    await service.receiveActivity(username, remoteUri, {
      id: remoteUri + "/accepts/" + suffix, type: "Accept", actor: remoteUri, object: out.followUri,
    });
    const after = await pool.query("SELECT status FROM federation_follows WHERE user_id = $1 AND direction = 'outbound'", [userId]);
    expect(after.rows[0].status).toBe("accepted");
    const followsApi = await app.inject({ method: "GET", url: "/api/v1/me/federation/follows", headers: { cookie } });
    expect(followsApi.statusCode).toBe(200);
    expect(followsApi.json().outbound[0].status).toBe("accepted");
    await app.close();
  });
});
