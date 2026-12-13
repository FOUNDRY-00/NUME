import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../../server/src/main.js";
import { createMaintenanceService } from "../src/maintenance.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-15-0123456789",
};
const suffix = randomBytes(4).toString("hex");

d("retention sweeps (Phase 15)", () => {
  it("purges stale operational rows and keeps fresh ones", async () => {
    const built = buildServer(env);
    await built.app.ready();
    const pool = built.pool!;

    const email = "maint_" + suffix + "@example.com";
    const username = "maint_" + suffix;
    const reg = await built.app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, username, password: "correct-horse-battery" } });
    expect(reg.statusCode).toBe(201);
    const login = await built.app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: email, password: "correct-horse-battery" } });
    expect(login.statusCode).toBe(200);
    const userId = (await pool.query("SELECT id FROM users WHERE username = $1", [username])).rows[0].id;

    await pool.query("INSERT INTO outbox (topic, payload, created_at, dispatched_at) VALUES ($1, $2, now() - interval '30 days', now())", ["maint.test", "{}"]);
    await pool.query("INSERT INTO outbox (topic, payload, created_at, dispatched_at) VALUES ($1, $2, now(), now())", ["maint.fresh", "{}"]);
    await pool.query("INSERT INTO login_attempts (identifier, success, created_at) VALUES ($1, true, now() - interval '120 days')", ["old@example.com"]);
    await pool.query("INSERT INTO login_attempts (identifier, success, created_at) VALUES ($1, true, now())", ["new@example.com"]);
    await pool.query("UPDATE sessions SET expires_at = now() - interval '40 days' WHERE user_id = $1", [userId]);
    await pool.query("INSERT INTO auth_tokens (user_id, kind, token_hash, expires_at) VALUES ($1, 'email_verify', $2, now() - interval '10 days')", [userId, "stale-hash-" + suffix]);

    const swept = await createMaintenanceService(pool).sweep();
    expect(swept.outbox).toBeGreaterThanOrEqual(1);
    expect(swept.loginAttempts).toBeGreaterThanOrEqual(1);
    expect(swept.sessions).toBeGreaterThanOrEqual(1);
    expect(swept.authTokens).toBeGreaterThanOrEqual(1);

    const stale = await pool.query("SELECT count(*)::int AS n FROM outbox WHERE topic = 'maint.test'");
    expect(stale.rows[0].n).toBe(0);
    const fresh = await pool.query("SELECT count(*)::int AS n FROM outbox WHERE topic = 'maint.fresh'");
    expect(fresh.rows[0].n).toBe(1);
    const attempts = await pool.query("SELECT count(*)::int AS n FROM login_attempts WHERE identifier = 'old@example.com'");
    expect(attempts.rows[0].n).toBe(0);
    const keptAttempts = await pool.query("SELECT count(*)::int AS n FROM login_attempts WHERE identifier = 'new@example.com'");
    expect(keptAttempts.rows[0].n).toBe(1);
    const sessions = await pool.query("SELECT count(*)::int AS n FROM sessions WHERE user_id = $1", [userId]);
    expect(sessions.rows[0].n).toBe(0);
    const audit = await pool.query("SELECT count(*)::int AS n FROM audit_log WHERE entity = 'user' AND entity_id = $1", [userId]);
    expect(audit.rows[0].n).toBeGreaterThan(0); // audit log is never swept
    await built.app.close();
  });
});
