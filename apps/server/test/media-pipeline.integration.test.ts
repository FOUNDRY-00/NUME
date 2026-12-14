import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildServer } from "../src/main.js";
import { createMediaHandlers } from "../../worker/src/media.js";
import { encodePngThumbnail, EICAR_TEST_STRING, imageDimensions } from "@nume/core";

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

type MediaEvt = Parameters<ReturnType<typeof createMediaHandlers>[string]>[0];
const evt = (payload: Record<string, unknown>): MediaEvt => ({ payload }) as unknown as MediaEvt;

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

d("media pipeline completion (Phase 21)", () => {
  let cookie = "";
  let username = "";
  beforeAll(async () => {
    mediaRoot = await mkdtemp(join(tmpdir(), "nume-media21-"));
    const u = await setupUser("mp");
    cookie = u.cookie;
    username = u.username;
  });

  it("scans uploads, records dimensions and writes a thumbnail", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const png = encodePngThumbnail(640, 320);
    const up = await app.inject({ method: "POST", url: "/api/v1/media", headers: { cookie, "content-type": "image/png" }, payload: png });
    expect(up.statusCode).toBe(201);
    const mediaId = up.json().mediaId;
    await createMediaHandlers(pool!, { mediaRoot })["media.uploaded"](evt({ mediaId }));
    const row = await pool!.query("SELECT scan_status, scan_detail, width, height, thumb_path FROM media_files WHERE id = $1", [mediaId]);
    expect(row.rows[0].scan_status).toBe("clean");
    expect(Number(row.rows[0].width)).toBe(640);
    expect(Number(row.rows[0].height)).toBe(320);
    expect(row.rows[0].thumb_path).toBeTruthy();
    const thumb = await readFile(join(mediaRoot, row.rows[0].thumb_path));
    expect(imageDimensions(thumb)).toEqual({ width: 320, height: 160 });
    await app.close();
  });

  it("marks infected uploads", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const bad = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(EICAR_TEST_STRING, "latin1"),
    ]);
    const up = await app.inject({ method: "POST", url: "/api/v1/media", headers: { cookie, "content-type": "image/png" }, payload: bad });
    expect(up.statusCode).toBe(201);
    const mediaId = up.json().mediaId;
    await createMediaHandlers(pool!, { mediaRoot })["media.uploaded"](evt({ mediaId }));
    const row = await pool!.query("SELECT scan_status, thumb_path FROM media_files WHERE id = $1", [mediaId]);
    expect(row.rows[0].scan_status).toBe("infected");
    expect(row.rows[0].thumb_path).toBeNull();
    await app.close();
  });

  it("wires avatars into profiles end to end", async () => {
    const env = baseEnv();
    const { app, pool } = buildServer(env);
    await app.ready();
    const png = encodePngThumbnail(48, 48);
    const put = await app.inject({ method: "PUT", url: "/api/v1/me/avatar", headers: { cookie, "content-type": "image/png" }, payload: png });
    expect(put.statusCode).toBe(200);
    expect(put.json().avatarUrl).toBe("/api/v1/users/" + username + "/avatar");

    const me = await app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json().profile.avatarUrl).toBe("/api/v1/users/" + username + "/avatar");

    const profile = await app.inject({ method: "GET", url: "/api/v1/users/" + username });
    expect(profile.statusCode).toBe(200);
    expect(profile.json().avatarUrl).toBe("/api/v1/users/" + username + "/avatar");

    const pub = await app.inject({ method: "GET", url: "/api/v1/users/" + username + "/avatar" });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers["content-type"]).toContain("image/png");
    expect(pub.rawPayload.equals(png)).toBe(true);

    const scanRow = await pool!.query("SELECT scan_status, width, height FROM media_files WHERE id = $1", [put.json().mediaId]);
    expect(scanRow.rows[0].scan_status).toBe("clean");
    expect(Number(scanRow.rows[0].width)).toBe(48);

    const del = await app.inject({ method: "DELETE", url: "/api/v1/me/avatar", headers: { cookie } });
    expect(del.statusCode).toBe(200);
    const gone = await app.inject({ method: "GET", url: "/api/v1/users/" + username + "/avatar" });
    expect(gone.statusCode).toBe(404);
    await app.close();
  });

  it("rejects avatars that fail the malware scan", async () => {
    const env = baseEnv();
    const { app } = buildServer(env);
    await app.ready();
    const bad = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(EICAR_TEST_STRING, "latin1"),
    ]);
    const put = await app.inject({ method: "PUT", url: "/api/v1/me/avatar", headers: { cookie, "content-type": "image/png" }, payload: bad });
    expect(put.statusCode).toBe(400);
    const video = await app.inject({ method: "PUT", url: "/api/v1/me/avatar", headers: { cookie, "content-type": "video/mp4" }, payload: Buffer.from([0, 0, 0, 24, 102, 116, 121, 112]) });
    expect(video.statusCode).toBe(400);
    await app.close();
  });
});
