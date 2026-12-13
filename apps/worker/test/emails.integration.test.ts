import { beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { createConsoleMailTransport, createDbPool, createOutboxDispatcher, enqueueOutbox, type DbPool, type MailTransport } from '@nume/core';
import { buildServer } from '../../server/src/main.js';
import { createEmailHandlers, createEmailRescuer } from '../src/emails.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-12-0123456789",
};
const suffix = randomBytes(4).toString("hex");
let pool: DbPool | null = null;
let userEmail = "";
let userId = "";

async function dispatchOutbox(transport: MailTransport): Promise<void> {
  const db = pool as DbPool;
  const dispatch = createOutboxDispatcher(createEmailHandlers(db, transport));
  for (let i = 0; i < 5; i += 1) {
    const handled = await dispatch(db, 50);
    if (handled === 0) break;
  }
}

d("email delivery (Phase 12, worker)", () => {
  beforeAll(async () => {
    pool = createDbPool(env.DATABASE_URL);
    const { app } = buildServer(env);
    await app.ready();
    userEmail = "mailer_" + suffix + "@example.com";
    const reg = await app.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: userEmail, username: "mailer_" + suffix, password: "correct-horse-battery" },
    });
    expect(reg.statusCode).toBe(201);
    const list = await app.inject({ method: "GET", url: "/api/v1/search?q=mailer_" + suffix + "&type=users" });
    const found = list.json().users.find((u: { username: string }) => u.username === "mailer_" + suffix);
    userId = found.id;
    await app.close();
  });

  it("delivers the verification email recorded in the outbox", async () => {
    await dispatchOutbox(createConsoleMailTransport(() => undefined));
    const db = pool as DbPool;
    const res = await db.query<{ template: string; status: string; transport: string; subject: string }>(
      "SELECT template, status, transport, subject FROM email_messages WHERE recipient = $1 ORDER BY created_at",
      [userEmail],
    );
    const rows = res.rows as Array<{ template: string; status: string; transport: string; subject: string }>;
    const verification = rows.find((r) => r.template === "user.verification_email");
    expect(verification).toBeTruthy();
    expect(verification?.status).toBe("sent");
    expect(verification?.transport).toBe("console");
    expect(verification?.subject).toContain("NUME");
  });

  it("delivers a password recovery email when requested", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const req = await app.inject({
      method: "POST", url: "/api/v1/auth/password-recovery/request",
      payload: { email: userEmail },
    });
    expect(req.statusCode).toBe(200);
    await app.close();
    await dispatchOutbox(createConsoleMailTransport(() => undefined));
    const db = pool as DbPool;
    const res = await db.query<{ template: string; status: string }>(
      "SELECT template, status FROM email_messages WHERE recipient = $1 ORDER BY created_at",
      [userEmail],
    );
    const rows = res.rows as Array<{ template: string; status: string }>;
    const reset = rows.find((r) => r.template === "user.password_reset");
    expect(reset).toBeTruthy();
    expect(reset?.status).toBe("sent");
  });

  it("retries failures with backoff until MAX_ATTEMPTS, then fails terminally", async () => {
    const db = pool as DbPool;
    await enqueueOutbox(db, "user.verification_email.requested", { userId, email: "broken_" + suffix + "@example.com", token: "tok" });
    const broken: MailTransport = {
      name: "broken",
      send: async () => {
        throw new Error("relay down");
      },
    };
    await dispatchOutbox(broken);
    let row = (await db.query<{ status: string; attempts: number; error: string | null }>(
      "SELECT status, attempts, error FROM email_messages WHERE recipient = $1",
      ["broken_" + suffix + "@example.com"],
    )).rows[0] as { status: string; attempts: number; error: string | null } | undefined;
    expect(row).toBeTruthy();
    expect(row?.status).toBe("queued"); // first failure re-queues for retry
    expect(row?.attempts).toBe(1);
    expect(row?.error).toContain("relay down");

    const rescuer = createEmailRescuer(db, broken, { immediate: true });
    for (let i = 0; i < 5; i += 1) {
      await rescuer.rescueDue();
    }
    row = (await db.query<{ status: string; attempts: number; error: string | null }>(
      "SELECT status, attempts, error FROM email_messages WHERE recipient = $1",
      ["broken_" + suffix + "@example.com"],
    )).rows[0] as { status: string; attempts: number; error: string | null } | undefined;
    expect(row?.status).toBe("failed");
    expect(row?.attempts).toBeGreaterThanOrEqual(5);

    // recovery: a healthy transport rescues a freshly queued message.
    await enqueueOutbox(db, "user.verification_email.requested", { userId, email: "recovered_" + suffix + "@example.com", token: "tok" });
    await dispatchOutbox(broken); // queued with backoff
    const healthy = createEmailRescuer(db, createConsoleMailTransport(() => undefined), { immediate: true });
    const rescued = await healthy.rescueDue();
    expect(rescued).toBeGreaterThanOrEqual(1);
    const healed = (await db.query<{ status: string }>(
      "SELECT status FROM email_messages WHERE recipient = $1",
      ["recovered_" + suffix + "@example.com"],
    )).rows[0] as { status: string } | undefined;
    expect(healed?.status).toBe("sent");
  });

  it("ignores malformed payloads", async () => {
    const db = pool as DbPool;
    const before = await db.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM email_messages");
    await enqueueOutbox(db, "user.verification_email.requested", {});
    await dispatchOutbox(createConsoleMailTransport(() => undefined));
    const after = await db.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM email_messages");
    expect(Number(after.rows[0]?.count)).toBe(Number(before.rows[0]?.count));
  });
});
