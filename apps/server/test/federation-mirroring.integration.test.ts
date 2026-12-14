import { beforeAll, describe, expect, it } from "vitest";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { signHttpRequest } from "@nume/core";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const BASE = "https://nume.test";
const baseEnv = () => ({
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-24-0123456789",
  PUBLIC_BASE_URL: BASE,
});

const remote = generateKeyPairSync("rsa", { modulusLength: 2048 });
const remotePriv = remote.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const remotePub = remote.publicKey.export({ type: "spki", format: "pem" }).toString();
const remoteUri = "https://remote.example/users/writer";
const noteUri = "https://remote.example/notes/" + suffix;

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

async function deliver(app: ReturnType<typeof buildServer>["app"], username: string, activity: Record<string, unknown>) {
  const body = JSON.stringify(activity);
  const signed = signHttpRequest({
    method: "POST",
    url: BASE + "/api/v1/ap/users/" + username + "/inbox",
    body,
    keyId: remoteUri + "#main-key",
    privateKeyPem: remotePriv,
  });
  return app.inject({
    method: "POST",
    url: "/api/v1/ap/users/" + username + "/inbox",
    headers: { ...signed, "content-type": "application/activity+json" },
    payload: body,
  });
}

d("federation content mirroring (Phase 24)", () => {
  let cookie = "";
  let username = "";
  beforeAll(async () => {
    const u = await setupUser("mir");
    cookie = u.cookie;
    username = u.username;
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await pool!.query("UPDATE platform_config SET value = 'true'::jsonb WHERE key = 'federation_enabled'");
    await pool!.query(
      "INSERT INTO remote_actors (uri, handle, domain, inbox_url, public_key_pem) VALUES ($1, $2, $3, $4, $5) " +
        "ON CONFLICT (uri) DO UPDATE SET public_key_pem = EXCLUDED.public_key_pem",
      [remoteUri, "writer@remote.example", "remote.example", "https://remote.example/inbox", remotePub],
    );
    await app.close();
    void cookie;
  });

  it("mirrors a signed Create/Note delivery into remote_objects", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const res = await deliver(app, username, {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: remoteUri + "/creates/" + suffix,
      type: "Create",
      actor: remoteUri,
      object: {
        id: noteUri,
        type: "Note",
        content: "<p>Hello from the <b>fediverse</b> <script>alert(1)</script></p>",
        published: "2026-12-14T00:00:00Z",
      },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().handled).toBe(true);
    const row = await pool!.query("SELECT content_text, actor_uri FROM remote_objects WHERE uri = $1", [noteUri]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].actor_uri).toBe(remoteUri);
    expect(row.rows[0].content_text).toContain("Hello from the");
    expect(row.rows[0].content_text).not.toContain("<script>");
    await app.close();
  });

  it("exposes mirrored notes on the read-only federation timeline", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const timeline = await app.inject({ method: "GET", url: "/api/v1/federation/timeline" });
    expect(timeline.statusCode).toBe(200);
    const item = timeline.json().items.find((i: { uri: string }) => i.uri === noteUri);
    expect(item).toBeTruthy();
    expect(item.actorUri).toBe(remoteUri);
    expect(item.actorHandle).toBe("writer@remote.example");
    expect(item.content).toContain("Hello from the");
    await app.close();
  });

  it("does not duplicate notes across separate Create deliveries of the same object", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const res = await deliver(app, username, {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: remoteUri + "/creates-again/" + suffix,
      type: "Create",
      actor: remoteUri,
      object: { id: noteUri, type: "Note", content: "Hello from the fediverse again" },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().handled).toBe(true);
    const rows = await pool!.query("SELECT count(*)::int AS n FROM remote_objects WHERE uri = $1", [noteUri]);
    expect(rows.rows[0].n).toBe(1);
    await app.close();
  });

  it("removes a note on a signed Delete delivery", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const res = await deliver(app, username, {
      "@context": "https://www.w3.org/ns/activitystreams",
      id: remoteUri + "/deletes/" + suffix,
      type: "Delete",
      actor: remoteUri,
      object: noteUri,
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().handled).toBe(true);
    const rows = await pool!.query("SELECT count(*)::int AS n FROM remote_objects WHERE uri = $1", [noteUri]);
    expect(rows.rows[0].n).toBe(0);
    await app.close();
  });
});
