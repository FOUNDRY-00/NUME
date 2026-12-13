import { describe, expect, it } from "vitest";
import {
  APPEAL_DECISIONS,
  REPORT_REASONS,
  RESOLUTIONS,
  parseAppealDecision,
  parseReason,
  parseResolution,
  parseTargetType,
  validateDetails,
  validateStatement,
} from "../src/modules/moderation/service.js";

describe("moderation input validation (Phase 9)", () => {
  it("accepts every declared reason and rejects unknown ones", () => {
    for (const r of REPORT_REASONS) expect(parseReason(r)).toBe(r);
    expect(() => parseReason("vibes")).toThrow();
    expect(() => parseReason(undefined)).toThrow();
  });

  it("validates target types and resolutions", () => {
    expect(parseTargetType("post")).toBe("post");
    expect(parseTargetType("comment")).toBe("comment");
    expect(parseTargetType("user")).toBe("user");
    expect(() => parseTargetType("community")).toThrow();
    for (const r of RESOLUTIONS) expect(parseResolution(r)).toBe(r);
    expect(() => parseResolution("nuke")).toThrow();
    for (const dcn of APPEAL_DECISIONS) expect(parseAppealDecision(dcn)).toBe(dcn);
    expect(() => parseAppealDecision("maybe")).toThrow();
  });

  it("bounds details and requires a statement", () => {
    expect(validateDetails(undefined)).toBe("");
    expect(validateDetails("  spam bot  ")).toBe("spam bot");
    expect(() => validateDetails("x".repeat(2001))).toThrow();
    expect(validateStatement("  please review  ")).toBe("please review");
    expect(() => validateStatement("   ")).toThrow();
    expect(() => validateStatement("x".repeat(2001))).toThrow();
  });
});
