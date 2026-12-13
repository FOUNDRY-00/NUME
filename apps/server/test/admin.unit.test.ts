import { describe, expect, it } from "vitest";
import { parseSettingsPatch, SETTING_KEYS } from "../src/modules/admin/public-api.js";

describe("admin settings parsing (Phase 13)", () => {
  it("accepts valid patches", () => {
    expect(parseSettingsPatch({ registration_open: false })).toEqual({ registration_open: false });
    expect(parseSettingsPatch({ maintenance_message: "brb", max_upload_mb: 50 })).toEqual({
      maintenance_message: "brb",
      max_upload_mb: 50,
    });
  });

  it("rejects unknown keys, empties and bad types", () => {
    expect(() => parseSettingsPatch({ nukes: true })).toThrow();
    expect(() => parseSettingsPatch({})).toThrow();
    expect(() => parseSettingsPatch({ registration_open: "yes" })).toThrow();
    expect(() => parseSettingsPatch({ max_upload_mb: 0 })).toThrow();
    expect(() => parseSettingsPatch({ max_upload_mb: 99999 })).toThrow();
    expect(() => parseSettingsPatch({ maintenance_message: "x".repeat(281) })).toThrow();
    expect(() => parseSettingsPatch(null)).toThrow();
    expect(() => parseSettingsPatch([1])).toThrow();
  });

  it("exposes the whitelisted setting keys", () => {
    expect(SETTING_KEYS).toContain("registration_open");
  });
});
