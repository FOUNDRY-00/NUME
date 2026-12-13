import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildServer } from "../src/main.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-13-0123456789",
};
const suffix = randomBytes(4).toString("hex");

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
  return { cookie: String(login.headers["set-cookie"]).split(";")[0] ?? "", username, email, password };
}

async function findUserId(app: FastifyInstance, cookie: string, q: string): Promise<string> {
  const res = await app.inject({ method: "GET", url: "/api/v1/admin/users?q=" + encodeURIComponent(q), headers: { cookie } });
  expect(res.statusCode).toBe(200);
  const users = res.json().users as Array<{ id: string; username: string }>;
  expect(users.length).toBeGreaterThanOrEqual(1);
  return users[0].id;
}

d("admin & platform tooling (Phase 13)", () => {
  let adminCookie = "";
  let adminUsername = "";
  let staffCookie = "";
  let plainCookie = "";

  beforeAll(async () => {
    const admin = await setupUser("ad");
    const staff = await setupUser("st");
    const plain = await setupUser("pl");
    adminCookie = admin.cookie;
    adminUsername = admin.username;
    staffCookie = staff.cookie;
    plainCookie = plain.cookie;
    const built = buildServer(env);
    await built.app.ready();
    await built.pool!.query("INSERT INTO platform_roles (user_id, role) SELECT id, 'admin' FROM users WHERE username = $1", [admin.username]);
    await built.pool!.query("INSERT INTO platform_roles (user_id, role) SELECT id, 'staff' FROM users WHERE username = $1", [staff.username]);
    await built.app.close();
  });

  it("platform routes reject members without staff roles", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const stats = await app.inject({ method: "GET", url: "/api/v1/admin/stats", headers: { cookie: plainCookie } });
    expect(stats.statusCode).toBe(403);
    const put = await app.inject({ method: "PUT", url: "/api/v1/admin/settings", headers: { cookie: plainCookie }, payload: { registration_open: false } });
    expect(put.statusCode).toBe(403);
    const anon = await app.inject({ method: "GET", url: "/api/v1/admin/stats" });
    expect(anon.statusCode).toBe(401);
    await app.close();
  });

  it("staff can read platform data but not mutate it", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const stats = await app.inject({ method: "GET", url: "/api/v1/admin/stats", headers: { cookie: staffCookie } });
    expect(stats.statusCode).toBe(200);
    expect(stats.json().users.active).toBeGreaterThanOrEqual(3);
    const users = await app.inject({ method: "GET", url: "/api/v1/admin/users?q=" + suffix, headers: { cookie: staffCookie } });
    expect(users.statusCode).toBe(200);
    expect(users.json().total).toBeGreaterThanOrEqual(3);
    const bad = await app.inject({ method: "GET", url: "/api/v1/admin/users?status=bogus", headers: { cookie: staffCookie } });
    expect(bad.statusCode).toBe(400);
    const forbidden = await app.inject({ method: "POST", url: "/api/v1/admin/users/00000000-0000-0000-0000-000000000000/status", headers: { cookie: staffCookie }, payload: { status: "suspended" } });
    expect(forbidden.statusCode).toBe(403);
    await app.close();
  });

  it("admins can suspend and restore users, and sessions die with suspension", async () => {
    const victim = await setupUser("vi");
    const { app } = buildServer(env);
    await app.ready();
    const victimId = await findUserId(app, adminCookie, victim.username);
    const adminId = await findUserId(app, adminCookie, adminUsername);

    const self = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + adminId + "/status", headers: { cookie: adminCookie }, payload: { status: "suspended" } });
    expect(self.statusCode).toBe(400);
    const bad = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + victimId + "/status", headers: { cookie: adminCookie }, payload: { status: "obliterated" } });
    expect(bad.statusCode).toBe(400);

    const susp = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + victimId + "/status", headers: { cookie: adminCookie }, payload: { status: "suspended", reason: "phase 13 test" } });
    expect(susp.statusCode).toBe(200);
    expect(susp.json().status).toBe("suspended");
    const deniedLogin = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: victim.email, password: victim.password } });
    expect(deniedLogin.statusCode).toBe(403);

    const restore = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + victimId + "/status", headers: { cookie: adminCookie }, payload: { status: "active" } });
    expect(restore.statusCode).toBe(200);
    const okLogin = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: victim.email, password: victim.password } });
    expect(okLogin.statusCode).toBe(200);
    await app.close();
  });

  it("platform roles can be granted and revoked with guard rails", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const staffId = await findUserId(app, adminCookie, "st_" + suffix);
    const adminId = await findUserId(app, adminCookie, adminUsername);

    const badRole = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + staffId + "/roles", headers: { cookie: adminCookie }, payload: { role: "emperor" } });
    expect(badRole.statusCode).toBe(400);
    const grant = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + staffId + "/roles", headers: { cookie: adminCookie }, payload: { role: "admin" } });
    expect(grant.statusCode).toBe(200);
    expect(grant.json().roles).toContain("admin");

    const selfRevoke = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + adminId + "/roles", headers: { cookie: adminCookie }, payload: { role: "admin", op: "revoke" } });
    expect(selfRevoke.statusCode).toBe(400);

    const revoke = await app.inject({ method: "POST", url: "/api/v1/admin/users/" + staffId + "/roles", headers: { cookie: adminCookie }, payload: { role: "admin", op: "revoke" } });
    expect(revoke.statusCode).toBe(200);
    expect(revoke.json().roles).not.toContain("admin");
    expect(revoke.json().roles).toContain("staff");
    await app.close();
  });

  it("platform settings gate registration at runtime", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const before = await app.inject({ method: "GET", url: "/api/v1/admin/settings", headers: { cookie: staffCookie } });
    expect(before.statusCode).toBe(200);
    expect(before.json().settings.registration_open).toBe(true);

    const close = await app.inject({ method: "PUT", url: "/api/v1/admin/settings", headers: { cookie: adminCookie }, payload: { registration_open: false } });
    expect(close.statusCode).toBe(200);
    const rejected = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "late_" + suffix + "@example.com", username: "late_" + suffix, password: "correct-horse-battery" } });
    expect(rejected.statusCode).toBe(403);

    const reopen = await app.inject({ method: "PUT", url: "/api/v1/admin/settings", headers: { cookie: adminCookie }, payload: { registration_open: true, max_upload_mb: 150 } });
    expect(reopen.statusCode).toBe(200);
    const accepted = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email: "late_" + suffix + "@example.com", username: "late_" + suffix, password: "correct-horse-battery" } });
    expect(accepted.statusCode).toBe(201);
    const badKey = await app.inject({ method: "PUT", url: "/api/v1/admin/settings", headers: { cookie: adminCookie }, payload: { chaos_mode: true } });
    expect(badKey.statusCode).toBe(400);
    await app.close();
  });

  it("email journal and audit log are inspectable", async () => {
    const built = buildServer(env);
    await built.app.ready();
    const recipient = "journal_" + suffix + "@example.com";
    await built.pool!.query("INSERT INTO email_messages (recipient, subject, template, status, transport) VALUES ($1, $2, $3, $4, $5)", [recipient, "Welcome to NUME", "verification", "sent", "console"]);
    const emails = await built.app.inject({ method: "GET", url: "/api/v1/admin/emails?status=sent&limit=100", headers: { cookie: staffCookie } });
    expect(emails.statusCode).toBe(200);
    const mine = (emails.json().emails as Array<{ recipient: string; status: string }>).filter((e) => e.recipient === recipient);
    expect(mine.length).toBe(1);
    expect(mine[0].status).toBe("sent");

    const audit = await built.app.inject({ method: "GET", url: "/api/v1/admin/audit?entity=user&limit=100", headers: { cookie: staffCookie } });
    expect(audit.statusCode).toBe(200);
    const actions: string[] = audit.json().events.map((e: { action: string }) => e.action);
    expect(actions).toContain("admin.user.status_changed");
    expect(actions).toContain("admin.role.granted");
    const platformAudit = await built.app.inject({ method: "GET", url: "/api/v1/admin/audit?entity=platform&limit=100", headers: { cookie: staffCookie } });
    const platformActions: string[] = platformAudit.json().events.map((e: { action: string }) => e.action);
    expect(platformActions).toContain("admin.settings.updated");
    await built.app.close();
  });
});
