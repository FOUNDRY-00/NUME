import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildServer } from "../src/main.js";
import { createSpamHandlers } from "../../worker/src/spam.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
let mediaRoot = "";
const baseEnv = () => ({
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-21-0123456789",
  MEDIA_ROOT: mediaRoot,
});

type SpamEvt = Parameters<ReturnType<typeof createSpamHandlers>[string]>[0];
const evt = (payload: Record<string, unknown>): SpamEvt => ({ payload }) as unknown as SpamEvt;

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

const SPAM_BODY =
  "free money crypto giveaway BUY NOW http://bit.ly/aa http://bit.ly/bb http://more.xyz http://x.click http://y.top http://z.loan";
const CLEAN_BODY = "I finally got the migration script working; sharing my notes here so the rest of the team can reuse them.";

d("AI moderation (Phase 21)", () => {
  let cookie = "";
  let username = "";
  let slug = "";
  beforeAll(async () => {
    mediaRoot = await mkdtemp(join(tmpdir(), "nume-aimod-"));
    const u = await setupUser("am");
    cookie = u.cookie;
    username = u.username;
  });

  it("scores a spammy post, auto-files one anonymous report, and never duplicates it", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    slug = "aimod" + suffix;
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie }, payload: { slug, name: "AI Mod " + suffix } });
    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts", headers: { cookie },
      payload: { type: "text", title: "HOT DEAL", body: SPAM_BODY },
    });
    expect(post.statusCode).toBe(201);
    const postId = post.json().postId;
    const handlers = createSpamHandlers(pool!);
    await handlers["post.created"](evt({ postId }));
    await handlers["post.created"](evt({ postId }));

    const row = await pool!.query("SELECT spam_score, spam_reasons FROM posts WHERE id = $1", [postId]);
    expect(Number(row.rows[0].spam_score)).toBeGreaterThanOrEqual(0.5);
    expect(Array.isArray(row.rows[0].spam_reasons)).toBe(true);

    const rep = await pool!.query(
      "SELECT reporter_id, source, reason, status FROM content_reports WHERE target_type = 'post' AND target_id = $1 AND source = 'auto'",
      [postId],
    );
    expect(rep.rows).toHaveLength(1);
    expect(rep.rows[0].reporter_id).toBeNull();
    expect(rep.rows[0].source).toBe("auto");
    expect(rep.rows[0].reason).toBe("spam");
    expect(rep.rows[0].status).toBe("open");
    await app.close();
  });

  it("leaves clean posts untouched", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts", headers: { cookie },
      payload: { type: "text", title: "Migration notes", body: CLEAN_BODY },
    });
    expect(post.statusCode).toBe(201);
    const postId = post.json().postId;
    await createSpamHandlers(pool!)["post.created"](evt({ postId }));
    const row = await pool!.query("SELECT spam_score FROM posts WHERE id = $1", [postId]);
    expect(Number(row.rows[0].spam_score)).toBeLessThan(0.5);
    const rep = await pool!.query(
      "SELECT 1 FROM content_reports WHERE target_type = 'post' AND target_id = $1 AND source = 'auto'",
      [postId],
    );
    expect(rep.rows).toHaveLength(0);
    await app.close();
  });

  it("scores spammy comments too", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const posts = await pool!.query("SELECT id FROM posts ORDER BY created_at DESC LIMIT 1");
    const meRow = await pool!.query("SELECT id FROM users WHERE username = $1", [username]);
    const c = await pool!.query(
      "INSERT INTO comments (post_id, author_id, body, depth) VALUES ($1, $2, $3, 0) RETURNING id",
      [posts.rows[0].id, meRow.rows[0].id, SPAM_BODY],
    );
    const commentId = c.rows[0].id;
    await createSpamHandlers(pool!)["comment.created"](evt({ commentId }));
    const rep = await pool!.query(
      "SELECT community_id FROM content_reports WHERE target_type = 'comment' AND target_id = $1 AND source = 'auto'",
      [commentId],
    );
    expect(rep.rows).toHaveLength(1);
    await app.close();
  });

  it("respects the spam_moderation_enabled kill switch", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    await pool!.query(
      "INSERT INTO platform_config (key, value) VALUES ('spam_moderation_enabled', 'false'::jsonb) ON CONFLICT (key) DO UPDATE SET value = 'false'::jsonb",
    );
    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts", headers: { cookie },
      payload: { type: "text", title: "ANOTHER DEAL", body: SPAM_BODY },
    });
    expect(post.statusCode).toBe(201);
    const postId = post.json().postId;
    await createSpamHandlers(pool!)["post.created"](evt({ postId }));
    const row = await pool!.query("SELECT spam_score FROM posts WHERE id = $1", [postId]);
    expect(Number(row.rows[0].spam_score)).toBe(0);
    const rep = await pool!.query(
      "SELECT 1 FROM content_reports WHERE target_type = 'post' AND target_id = $1 AND source = 'auto'",
      [postId],
    );
    expect(rep.rows).toHaveLength(0);
    await pool!.query("UPDATE platform_config SET value = 'true'::jsonb WHERE key = 'spam_moderation_enabled'");
    await app.close();
  });
});
