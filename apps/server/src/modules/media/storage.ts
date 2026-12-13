/** Media storage primitives (Phase 11): type sniffing, limits, paths. */
import { validationError } from "@nume/core";

export const IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const VIDEO_MIMES = ["video/mp4", "video/webm"];
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 200 * 1024 * 1024;

export function sniffMime(bytes: Buffer): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6) {
    const head = bytes.toString("latin1", 0, 6);
    if (head === "GIF89a" || head === "GIF87a") return "image/gif";
  }
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 8 && bytes.toString("latin1", 4, 8) === "ftyp") return "video/mp4";
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm";
  return null;
}

export function kindOfMime(mime: string): "image" | "video" | null {
  if (IMAGE_MIMES.includes(mime)) return "image";
  if (VIDEO_MIMES.includes(mime)) return "video";
  return null;
}

export function validateUpload(mime: unknown, byteSize: number): { kind: "image" | "video"; mime: string } {
  if (typeof mime !== "string") throw validationError("A Content-Type is required");
  const kind = kindOfMime(mime);
  if (!kind) {
    throw validationError("Unsupported media type: only PNG, JPEG, GIF and WebP images and MP4, WebM videos are allowed");
  }
  const max = kind === "image" ? IMAGE_MAX_BYTES : VIDEO_MAX_BYTES;
  if (!Number.isFinite(byteSize) || byteSize <= 0) throw validationError("Empty upload");
  if (byteSize > max) {
    throw validationError(kind === "image" ? "Images are limited to 10 MB" : "Videos are limited to 200 MB");
  }
  return { kind, mime };
}

export function storagePathFor(kind: string, sha256: string, id: string): string {
  return kind + "/" + sha256.slice(0, 2) + "/" + sha256 + "-" + id + ".bin";
}
