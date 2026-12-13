import { describe, expect, it } from "vitest";
import { kindOfMime, sniffMime, storagePathFor, validateUpload, IMAGE_MAX_BYTES } from "../src/modules/media/storage.js";

function pngBytes(): Buffer {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
}

describe("media type sniffing (Phase 11)", () => {
  it("recognizes allowed formats by magic bytes", () => {
    expect(sniffMime(pngBytes())).toBe("image/png");
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from("GIF89a more"))).toBe("image/gif");
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]);
    expect(sniffMime(webp)).toBe("image/webp");
    const mp4 = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypisom"), Buffer.alloc(8)]);
    expect(sniffMime(mp4)).toBe("video/mp4");
    expect(sniffMime(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 9]))).toBe("video/webm");
  });

  it("returns null for unknown content and enforces declared types", () => {
    expect(sniffMime(Buffer.from("just some text"))).toBeNull();
    expect(kindOfMime("image/png")).toBe("image");
    expect(kindOfMime("video/mp4")).toBe("video");
    expect(kindOfMime("text/html")).toBeNull();
    expect(() => validateUpload("text/plain", 10)).toThrow(/Unsupported media type/);
    expect(() => validateUpload(undefined, 10)).toThrow(/Content-Type/);
    expect(() => validateUpload("image/png", 0)).toThrow(/Empty upload/);
    expect(() => validateUpload("image/png", IMAGE_MAX_BYTES + 1)).toThrow(/10 MB/);
    expect(validateUpload("image/png", 100)).toEqual({ kind: "image", mime: "image/png" });
  });

  it("builds shard-safe storage paths", () => {
    const p = storagePathFor("image", "abcdef1234567890", "11111111-2222-3333-4444-555555555555");
    expect(p).toBe("image/ab/abcdef1234567890-11111111-2222-3333-4444-555555555555.bin");
  });
});
