import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createSpamHandlers } from "../../worker/src/spam.js";
import { createTrustHandlers } from "../../worker/src/trust.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-25-0123456789",
};

type Evt = { payload: Record<string, unknown> };
const evt = (payload: Record<string, unknown>): Evt => ({ payload });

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

d("autonomous trust (Phase 25)", () => {
  let cookie = "";
  let username = "";
  beforeAll(async () => {
    const u = await setupUser("atr");
    cookie = u.cookie;
    username = u.username;
  });

  it("recomputes trust on content events, journals changes and broadcasts trust.updated", async () => {
    const env2 = env;
    const { app, pool } = buildServer(env2);
    await app.ready();
    const slug = "atrust" + suffix;
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie }, payload: { slug, name: "ATrust " + suffix } });
    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts", headers: { cookie },
      payload: { type: "text", title: "Trust probe", body: "plain constructive content for the community" },
    });
    expect(post.statusCode).toBe(201);
    const postId = post.json().postId;
    const authorId = (await pool!.query("SELECT id FROM users WHERE username = $1", [username])).rows[0].id;

    await createSpamHandlers(pool!)["post.created"](evt({ postId, authorId }));
    await createTrustHandlers(pool!)["post.created"](evt({ postId, authorId }));

    const trustRow = await pool!.query("SELECT score, band, signals FROM user_trust WHERE user_id = $1", [authorId]);
    expect(trustRow.rows).toHaveLength(1);
    expect(typeof trustRow.rows[0].score).toBe("number");
    const events = await pool!.query("SELECT changed, source FROM trust_events WHERE user_id = $1 ORDER BY created_at DESC", [authorId]);
    expect(events.rows.length).toBeGreaterThan(0);
    expect(events.rows[0].source).toBe("event");
    const broadcast = await pool!.query(
      "SELECT count(*)::int AS n FROM outbox WHERE topic = 'trust.updated' AND payload->>'userId' = $1",
      [authorId],
    );
    expect(broadcast.rows[0].n).toBeGreaterThan(0);
    await app.close();
  });

  it("serves an explainable self-service trust report", async () => {
    const env2 = env;
    const { app } = buildServer(env2);
    await app.ready();
    const report = await app.inject({ method: "GET", url: "/api/v1/me/trust", headers: { cookie } });
    expect(report.statusCode).toBe(200);
    const body = report.json();
    expect(typeof body.score).toBe("number");
    expect(["trusted", "standard", "restricted"]).toContain(body.band);
    expect(body.explanation).toContain("base score 50");
    expect(body.explanation.some((r: string) => r.includes("email verified"))).toBe(true);
    expect(Array.isArray(body.recentEvents)).toBe(true);
    await app.close();
  });
});
