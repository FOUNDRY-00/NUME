import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildServer } from "../src/main.js";
import { IMAGE_MAX_BYTES } from "../src/modules/media/storage.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
let mediaRoot = "";
const baseEnv = () => ({
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-11-0123456789",
  MEDIA_ROOT: mediaRoot,
});
let cookieA = "";
let cookieB = "";
let mediaId = "";
const pngBytes = () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);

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
  return String(login.headers["set-cookie"]).split(";")[0] ?? "";
}

d("media pipeline (Phase 11)", () => {
  beforeAll(async () => {
    mediaRoot = await mkdtemp(join(tmpdir(), "nume-media-"));
    cookieA = await setupUser("ma");
    cookieB = await setupUser("mb");
  });

  it("uploads an image and returns identical bytes to the owner", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const up = await app.inject({
      method: "POST", url: "/api/v1/media",
      headers: { cookie: cookieA, "content-type": "image/png" },
      payload: pngBytes(),
    });
    expect(up.statusCode).toBe(201);
    const body = up.json();
    expect(body.kind).toBe("image");
    expect(body.mime).toBe("image/png");
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    mediaId = body.mediaId;

    const down = await app.inject({ method: "GET", url: "/api/v1/media/" + mediaId, headers: { cookie: cookieA } });
    expect(down.statusCode).toBe(200);
    expect(down.headers["content-type"]).toContain("image/png");
    expect(down.rawPayload.equals(pngBytes())).toBe(true);
    await app.close();
  });

  it("denies other users until the media is attached to a visible post", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const denied = await app.inject({ method: "GET", url: "/api/v1/media/" + mediaId, headers: { cookie: cookieB } });
    expect(denied.statusCode).toBe(403);

    const slug = "mediac" + suffix;
    await app.inject({ method: "POST", url: "/api/v1/communities", headers: { cookie: cookieA }, payload: { slug, name: "Media Circle " + suffix } });
    const post = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: cookieA },
      payload: { type: "image", title: "Snapshot", body: "look", mediaIds: [mediaId] },
    });
    expect(post.statusCode).toBe(201);
    const postId = post.json().postId;

    const fetched = await app.inject({ method: "GET", url: "/api/v1/posts/" + postId, headers: { cookie: cookieB } });
    expect(fetched.statusCode).toBe(200);
    expect(fetched.json().media[0].id).toBe(mediaId);

    const allowed = await app.inject({ method: "GET", url: "/api/v1/media/" + mediaId, headers: { cookie: cookieB } });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.rawPayload.equals(pngBytes())).toBe(true);
    await app.close();
  });

  it("enforces attachment and content rules", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const slug = "mediac" + suffix;
    const noMedia = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: cookieA },
      payload: { type: "image", title: "No media" },
    });
    expect(noMedia.statusCode).toBe(400);
    const textWithMedia = await app.inject({
      method: "POST", url: "/api/v1/communities/" + slug + "/posts",
      headers: { cookie: cookieA },
      payload: { type: "text", title: "T", body: "b", mediaIds: [mediaId] },
    });
    expect(textWithMedia.statusCode).toBe(400);
    const badUpload = await app.inject({
      method: "POST", url: "/api/v1/media",
      headers: { cookie: cookieA, "content-type": "text/plain" },
      payload: Buffer.from("hello"),
    });
    expect(badUpload.statusCode).toBe(400);
    const fakePng = await app.inject({
      method: "POST", url: "/api/v1/media",
      headers: { cookie: cookieA, "content-type": "image/png" },
      payload: Buffer.from("not a png at all"),
    });
    expect(fakePng.statusCode).toBe(400);
    const huge = await app.inject({
      method: "POST", url: "/api/v1/media",
      headers: { cookie: cookieA, "content-type": "image/png" },
      payload: Buffer.alloc(IMAGE_MAX_BYTES + 1, 0x89),
    });
    expect(huge.statusCode).toBe(400);
    await app.close();
  });

  it("only the owner can delete media", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const denied = await app.inject({ method: "DELETE", url: "/api/v1/media/" + mediaId, headers: { cookie: cookieB } });
    expect(denied.statusCode).toBe(403);
    const ok = await app.inject({ method: "DELETE", url: "/api/v1/media/" + mediaId, headers: { cookie: cookieA } });
    expect(ok.statusCode).toBe(200);
    const gone = await app.inject({ method: "GET", url: "/api/v1/media/" + mediaId, headers: { cookie: cookieA } });
    expect(gone.statusCode).toBe(404);
    await app.close();
  });
});
