import { describe, expect, it } from "vitest";
import { createRateLimiter } from "@nume/core";
import { limitsForTier, API_KEY_PREFIX } from "../src/modules/developer/public-api.js";

describe("rate limiter (Phase 14)", () => {
  it("allows up to the limit inside a window, then denies with retry-after", () => {
    const limiter = createRateLimiter(60000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect(limiter.check("k", 5, t0).allowed).toBe(true);
    }
    const denied = limiter.check("k", 5, t0 + 1000);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("opens a fresh window after expiry", () => {
    const limiter = createRateLimiter(60000);
    const t0 = 2_000_000;
    for (let i = 0; i < 3; i++) limiter.check("k", 2, t0);
    expect(limiter.check("k", 2, t0).allowed).toBe(false);
    const fresh = limiter.check("k", 2, t0 + 60000);
    expect(fresh.allowed).toBe(true);
    expect(fresh.remaining).toBe(1);
  });

  it("tracks keys independently", () => {
    const limiter = createRateLimiter(60000);
    const t0 = 3_000_000;
    expect(limiter.check("a", 1, t0).allowed).toBe(true);
    expect(limiter.check("a", 1, t0).allowed).toBe(false);
    expect(limiter.check("b", 1, t0).allowed).toBe(true);
  });
});

describe("developer tier limits (Phase 14)", () => {
  it("maps tiers to limits and falls back to standard", () => {
    expect(limitsForTier("standard").perMinute).toBe(60);
    expect(limitsForTier("elevated").perMinute).toBe(300);
    expect(limitsForTier("internal").perMinute).toBe(1200);
    expect(limitsForTier("gold")).toEqual(limitsForTier("standard"));
  });

  it("uses the nume_ key prefix", () => {
    expect(API_KEY_PREFIX).toBe("nume_");
  });
});
