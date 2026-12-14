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
  APP_SECRET: "test-secret-for-phase-20c-01234567",
};
const suffix = randomBytes(4).toString("hex");
let cookie = "";
let userId = "";
let notifId = "";
let notifCreatedAt = "";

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

d("real-time layer (Phase 20)", () => {
  beforeAll(async () => {
    const user = await setupUser("live");
    cookie = user.cookie;
    const { app, pool } = buildServer(env);
    await app.ready();
    const found = await pool.query<{ id: string }>("SELECT id FROM users WHERE username = $1", [user.username]);
    userId = found.rows[0].id;
    const seeded = await pool.query<{ id: string; created_at: Date }>(
      "INSERT INTO notifications (user_id, type, data) VALUES ($1, 'follow', '{\"seed\": true}') RETURNING id, created_at",
      [userId],
    );
    notifId = seeded.rows[0].id;
    notifCreatedAt = new Date(seeded.rows[0].created_at).toISOString();
    await app.close();
  });

  it("rejects anonymous access", async () => {
    const { app } = buildServer(env);
    await app.ready();
    expect((await app.inject({ method: "GET", url: "/api/v1/realtime/stream" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/v1/realtime/cursor" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/v1/realtime/events" })).statusCode).toBe(401);
    await app.close();
  });

  it("returns a bootstrap cursor", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/realtime/cursor", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBe(notifId);
    expect(body.since).toBe(notifCreatedAt);
    await app.close();
  });

  it("replays events since a cursor", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    const before = await app.inject({
      method: "GET", url: "/api/v1/realtime/events?since=" + encodeURIComponent(new Date(Date.now() - 60000).toISOString()),
      headers: { cookie },
    });
    expect(before.statusCode).toBe(200);
    const ids: string[] = before.json().events.map((e: { id: string }) => e.id);
    expect(ids).toContain(notifId);

    const after = await app.inject({ method: "GET", url: "/api/v1/realtime/events?since=" + encodeURIComponent(notifCreatedAt), headers: { cookie } });
    expect(after.json().events.map((e: { id: string }) => e.id)).not.toContain(notifId);

    // a second, newer notification is picked up from the cursor
    const seeded = await pool.query<{ id: string }>(
      "INSERT INTO notifications (user_id, type) VALUES ($1, 'mention') RETURNING id",
      [userId],
    );
    const replay = await app.inject({ method: "GET", url: "/api/v1/realtime/events?since=" + encodeURIComponent(notifCreatedAt), headers: { cookie } });
    expect(replay.json().events.map((e: { id: string }) => e.id)).toContain(seeded.rows[0].id);
    await app.close();
  });
});
