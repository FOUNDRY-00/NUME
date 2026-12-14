import { describe, expect, it } from "vitest";
import {
  classifySpam,
  scanMediaBytes,
  imageDimensions,
  planThumbSize,
  encodePngThumbnail,
  EICAR_TEST_STRING,
} from "../src/index.js";

describe("spam classifier (Phase 21)", () => {
  it("allows ordinary discussion text", () => {
    const v = classifySpam({ text: "Has anyone tried the new release? I ran the benchmarks locally and the results look solid." });
    expect(v.action).toBe("allow");
    expect(v.score).toBeLessThan(0.5);
    expect(v.reasons).toHaveLength(0);
  });

  it("scores link stuffing and lexicon hits into review or block", () => {
    const v = classifySpam({
      text: "free money crypto giveaway BUY NOW http://bit.ly/aa http://bit.ly/bb http://more.xyz http://x.click http://y.top http://z.loan",
    });
    expect(v.score).toBeGreaterThanOrEqual(0.5);
    expect(v.reasons.some((r) => r.startsWith("spam_lexicon"))).toBe(true);
    expect(v.reasons).toContain("url_shortener");
    expect(v.reasons).toContain("suspicious_tld");
    expect(["review", "block"]).toContain(v.action);
  });

  it("flags shouting, repeated characters and mention/hashtag stuffing", () => {
    const v = classifySpam({ text: "AAAAAA!!!!!! @a @b @c @d @e @f #x #y #z #w #q #r CHECK THIS OUT NOW" });
    expect(v.score).toBeGreaterThan(0);
    expect(v.reasons.length).toBeGreaterThan(0);
  });

  it("adds risk for brand new accounts posting links", () => {
    const base = classifySpam({ text: "see http://example.com/post for details" });
    const fresh = classifySpam({ text: "see http://example.com/post for details", authorAccountAgeDays: 0 });
    expect(fresh.score).toBeGreaterThan(base.score);
    expect(fresh.reasons).toContain("new_account_with_link");
  });

  it("clamps the score into 0..1 and produces a valid action", () => {
    const v = classifySpam({ text: "x".repeat(500) });
    expect(v.score).toBeGreaterThanOrEqual(0);
    expect(v.score).toBeLessThanOrEqual(1);
    expect(["allow", "review", "block"]).toContain(v.action);
  });
});

describe("media scanning and thumbnails (Phase 21)", () => {
  const png = encodePngThumbnail(4, 4);

  it("marks clean image bytes clean", () => {
    const scan = scanMediaBytes(png);
    expect(scan.status).toBe("clean");
    expect(scan.detail.findings).toBeUndefined();
  });

  it("detects the EICAR test signature", () => {
    const infected = Buffer.concat([png, Buffer.from(EICAR_TEST_STRING, "latin1")]);
    const scan = scanMediaBytes(infected);
    expect(scan.status).toBe("infected");
    expect((scan.detail.findings as string[])).toContain("eicar_test_signature");
  });

  it("detects executable and script payloads", () => {
    expect(scanMediaBytes(Buffer.from("MZ" + "x".repeat(20))).status).toBe("infected");
    expect(scanMediaBytes(Buffer.from("#!/bin/sh" + "x".repeat(20))).status).toBe("infected");
    const script = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("<script>alert(1)</script>"),
    ]);
    expect((scanMediaBytes(script).detail.findings as string[])).toContain("script_payload");
  });

  it("encodes a valid placeholder PNG and parses its dimensions back", () => {
    const thumb = encodePngThumbnail(7, 5);
    expect(imageDimensions(thumb)).toEqual({ width: 7, height: 5 });
    expect(planThumbSize(1280, 640)).toEqual({ width: 320, height: 160 });
    expect(planThumbSize(100, 50)).toEqual({ width: 100, height: 50 });
  });

  it("parses GIF and JPEG headers", () => {
    const gifHeader = Buffer.alloc(4);
    gifHeader.writeUInt16LE(12, 0);
    gifHeader.writeUInt16LE(9, 2);
    const gif = Buffer.concat([Buffer.from("GIF89a"), gifHeader, Buffer.from([0, 0])]);
    expect(imageDimensions(gif)).toEqual({ width: 12, height: 9 });
    const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x09, 0x00, 0x0c, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14), sof, Buffer.from([0xff, 0xd9])]);
    expect(imageDimensions(jpeg)).toEqual({ width: 12, height: 9 });
    expect(imageDimensions(Buffer.from("not an image at all"))).toBeNull();
  });
});
