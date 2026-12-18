/**
 * Media pipeline (Phase 11): uploads, downloads, attachment checks.
 * Bytes are stored on a server-owned filesystem volume; metadata in
 * Postgres. Client-declared types are verified against magic bytes.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  enqueueOutbox,
  forbiddenError,
  imageDimensions,
  notFoundError,
  scanMediaBytes,
  validationError,
  writeAudit,
  type DbPool,
} from "@nume/core";
import type { CommunitiesService } from "../communities/public-api.js";
import { sniffMime, storagePathFor, validateUpload } from "./storage.js";

export interface MediaServiceOptions {
  mediaRoot: string;
  communities: CommunitiesService;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidMediaId(raw: unknown): raw is string {
  return typeof raw === "string" && UUID_RE.test(raw);
}

export function createMediaService(pool: DbPool, options: MediaServiceOptions) {
  const { mediaRoot, communities } = options;

  return {
    async upload(userId: string, input: { mime: unknown; bytes: unknown }) {
      const bytes = input.bytes;
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw validationError("Request body must be raw media bytes");
      const check = validateUpload(input.mime, bytes.length);
      const cfg = await pool.query<{ value: unknown }>("SELECT value FROM platform_config WHERE key = 'max_upload_mb'");
      const maxMb = Number(cfg.rows[0]?.value);
      if (Number.isFinite(maxMb) && maxMb > 0 && bytes.length > maxMb * 1024 * 1024) {
        throw validationError("Upload exceeds the platform limit of " + String(maxMb) + " MB");
      }
      const sniffed = sniffMime(bytes);
      if (sniffed !== check.mime) throw validationError("File contents do not match the declared media type");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const id = randomUUID();
      const rel = storagePathFor(check.kind, sha256, id);
      const abs = join(mediaRoot, rel);
      await mkdir(join(mediaRoot, check.kind, sha256.slice(0, 2)), { recursive: true });
      await writeFile(abs, bytes);
      const res = await pool.query<{ id: string }>(
        "INSERT INTO media_files (owner_id, kind, mime, byte_size, sha256, storage_path) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
        [userId, check.kind, check.mime, bytes.length, sha256, rel],
      );
      const row = res.rows[0];
      if (!row) throw new Error("media insert failed");
      // Phase 21: hand the upload to the worker for scanning/thumbnails.
      await enqueueOutbox(pool, "media.uploaded", { mediaId: row.id, kind: check.kind });
      return { mediaId: row.id, kind: check.kind, mime: check.mime, byteSize: bytes.length, sha256 };
    },

    /** Called by the content module before attaching media to a post. */
    async assertUsableMedia(userId: string, mediaIds: string[]): Promise<void> {
      for (const id of mediaIds) {
        const res = await pool.query<{ owner_id: string; status: string; scan_status: string }>(
          "SELECT owner_id, status, scan_status FROM media_files WHERE id = $1",
          [id],
        );
        const row = res.rows[0];
        if (!row || row.status !== "ready") throw validationError("Media attachment not found: " + id);
        if (row.scan_status === "infected") throw validationError("Infected media cannot be attached: " + id);
        if (row.owner_id !== userId) throw forbiddenError("You can only attach your own media");
      }
    },

    /** Owner-only unless the media is attached to a post the viewer can see. */
    async openForViewer(mediaId: string, viewerId: string) {
      const res = await pool.query<{ id: string; owner_id: string; kind: string; mime: string; byte_size: string | number; storage_path: string; status: string; scan_status: string }>(
        "SELECT id, owner_id, kind, mime, byte_size, storage_path, status, scan_status FROM media_files WHERE id = $1",
        [mediaId],
      );
      const row = res.rows[0];
      if (!row || row.status !== "ready" || row.scan_status === "infected") throw notFoundError("Media not found");
      if (row.owner_id !== viewerId) {
        const att = await pool.query<{ community_id: string }>(
          "SELECT p.community_id FROM post_media pm JOIN posts p ON p.id = pm.post_id WHERE pm.media_id = $1 LIMIT 1",
          [mediaId],
        );
        const cid = att.rows[0]?.community_id ?? null;
        const allowed = cid ? await communities.canView(cid, viewerId) : false;
        if (!allowed) throw forbiddenError("No access to this media");
      }
      const bytes = await readFile(join(mediaRoot, row.storage_path));
      return { id: row.id, kind: row.kind, mime: row.mime, byteSize: Number(row.byte_size), bytes };
    },

    /** Serve resized thumbnail for clean images, falling back to original if pending. */
    async openThumbnailForViewer(mediaId: string, viewerId: string) {
      const res = await pool.query<{ id: string; owner_id: string; kind: string; mime: string; storage_path: string; thumb_path: string | null; status: string; scan_status: string }>(
        "SELECT id, owner_id, kind, mime, storage_path, thumb_path, status, scan_status FROM media_files WHERE id = $1",
        [mediaId],
      );
      const row = res.rows[0];
      if (!row || row.status !== "ready" || row.scan_status === "infected") throw notFoundError("Media not found");
      if (row.owner_id !== viewerId) {
        const att = await pool.query<{ community_id: string }>(
          "SELECT p.community_id FROM post_media pm JOIN posts p ON p.id = pm.post_id WHERE pm.media_id = $1 LIMIT 1",
          [mediaId],
        );
        const cid = att.rows[0]?.community_id ?? null;
        const allowed = cid ? await communities.canView(cid, viewerId) : false;
        if (!allowed) throw forbiddenError("No access to this media");
      }
      if (row.thumb_path) {
        const thumbBytes = await readFile(join(mediaRoot, row.thumb_path)).catch(() => null);
        if (thumbBytes) return { mime: "image/png", bytes: thumbBytes };
      }
      const bytes = await readFile(join(mediaRoot, row.storage_path));
      return { mime: row.mime, bytes };
    },

    async remove(userId: string, mediaId: string) {
      const res = await pool.query<{ owner_id: string; storage_path: string; status: string }>(
        "SELECT owner_id, storage_path, status FROM media_files WHERE id = $1",
        [mediaId],
      );
      const row = res.rows[0];
      if (!row || row.status !== "ready") throw notFoundError("Media not found");
      if (row.owner_id !== userId) throw forbiddenError("You can only delete your own media");
      await pool.query("UPDATE media_files SET status = 'deleted' WHERE id = $1", [mediaId]);
      await unlink(join(mediaRoot, row.storage_path)).catch(() => undefined);
      return { deleted: true };
    },

    /**
     * Phase 21: avatars are wired end to end. Upload is scanned inline
     * (malware must never reach the volume), then attached to the profile.
     */
    async setAvatar(userId: string, input: { mime: unknown; bytes: unknown }) {
      const bytes = input.bytes;
      if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw validationError("Request body must be raw image bytes");
      const check = validateUpload(input.mime, bytes.length);
      if (check.kind !== "image") throw validationError("Avatars must be PNG, JPEG, GIF or WebP images");
      const sniffed = sniffMime(bytes);
      if (sniffed !== check.mime) throw validationError("File contents do not match the declared media type");
      const scan = scanMediaBytes(bytes);
      if (scan.status === "infected") throw validationError("This file failed the malware scan and was rejected");
      const dims = imageDimensions(bytes);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const id = randomUUID();
      const rel = storagePathFor("avatar", sha256, id);
      const abs = join(mediaRoot, rel);
      await mkdir(join(mediaRoot, "avatar", sha256.slice(0, 2)), { recursive: true });
      await writeFile(abs, bytes);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const ins = await client.query<{ id: string }>(
          "INSERT INTO media_files (owner_id, kind, mime, byte_size, sha256, storage_path, scan_status, scan_detail, width, height) " +
            "VALUES ($1, 'image', $2, $3, $4, $5, $6, $7::jsonb, $8, $9) RETURNING id",
          [userId, check.mime, bytes.length, sha256, rel, scan.status, JSON.stringify(scan.detail), dims ? dims.width : null, dims ? dims.height : null],
        );
        const mediaId = ins.rows[0]!.id;
        await client.query(
          "INSERT INTO profiles (user_id, avatar_media_id) VALUES ($1, $2) " +
            "ON CONFLICT (user_id) DO UPDATE SET avatar_media_id = EXCLUDED.avatar_media_id, updated_at = now()",
          [userId, mediaId],
        );
        await client.query("COMMIT");
        const uname = await pool.query<{ username: string }>("SELECT username::text AS username FROM users WHERE id = $1", [userId]);
        const username = uname.rows[0]?.username ?? "";
        await writeAudit(pool, { actorId: userId, action: "profile.avatar_updated", entity: "user", entityId: userId });
        return { mediaId, avatarUrl: "/api/v1/users/" + username + "/avatar" };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },

    async clearAvatar(userId: string) {
      await pool.query("UPDATE profiles SET avatar_media_id = NULL, updated_at = now() WHERE user_id = $1", [userId]);
      await writeAudit(pool, { actorId: userId, action: "profile.avatar_removed", entity: "user", entityId: userId });
      return { ok: true };
    },

    /** Public: serves the avatar image for an active user's profile. */
    async getAvatarByUsername(username: string) {
      const res = await pool.query<{ mime: string; storage_path: string }>(
        "SELECT mf.mime, mf.storage_path FROM profiles p JOIN users u ON u.id = p.user_id " +
          "JOIN media_files mf ON mf.id = p.avatar_media_id AND mf.status = 'ready' " +
          "WHERE u.username = $1 AND u.status = 'active' LIMIT 1",
        [username],
      );
      const row = res.rows[0];
      if (!row) throw notFoundError("Avatar not found");
      const bytes = await readFile(join(mediaRoot, row.storage_path)).catch(() => null);
      if (!bytes) throw notFoundError("Avatar not found");
      return { mime: row.mime, bytes };
    },
  };
}

export type MediaService = ReturnType<typeof createMediaService>;
