import { describe, expect, it } from "vitest";
import { parsePrefsPatch } from "../src/modules/notifications/service.js";

describe("notification prefs parsing (Phase 10)", () => {
  it("accepts boolean patches and ignores unknown keys", () => {
    expect(parsePrefsPatch({ replies: false })).toEqual({ replies: false });
    expect(parsePrefsPatch({ mentions: true, follows: false, bogus: 1 })).toEqual({ mentions: true, follows: false });
  });

  it("rejects non-boolean values and empty patches", () => {
    expect(() => parsePrefsPatch({ replies: "yes" })).toThrow();
    expect(() => parsePrefsPatch({})).toThrow();
    expect(() => parsePrefsPatch(undefined)).toThrow();
  });
});
