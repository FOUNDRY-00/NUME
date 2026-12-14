import { describe, expect, it } from "vitest";
import { computeTrustScore } from "../src/trust.js";

const base = {
  accountAgeDays: 1,
  emailVerified: false,
  contributionScore: 0,
  removedPosts90d: 0,
  failedLogins90d: 0,
  moderationActions90d: 0,
};

describe("trust scoring (Phase 18)", () => {
  it("a fresh unverified account is standard", () => {
    expect(computeTrustScore(base)).toEqual({ score: 50, band: "standard" });
  });

  it("verified, aged, contributing accounts become trusted", () => {
    const result = computeTrustScore({ ...base, emailVerified: true, accountAgeDays: 200, contributionScore: 150 });
    expect(result.band).toBe("trusted");
    expect(result.score).toBeGreaterThanOrEqual(70);
  });

  it("removed posts and moderation actions drag the score down", () => {
    const result = computeTrustScore({ ...base, removedPosts90d: 2, moderationActions90d: 2 });
    expect(result.band).toBe("restricted");
  });

  it("clamps to 0..100", () => {
    expect(computeTrustScore({ ...base, removedPosts90d: 100 }).score).toBe(0);
    expect(computeTrustScore({ ...base, emailVerified: true, accountAgeDays: 9999, contributionScore: 100000 }).score).toBeLessThanOrEqual(100);
  });
});
