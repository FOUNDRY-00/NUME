import { describe, expect, it } from "vitest";
import {
  SEARCH_SORTS,
  SEARCH_TYPES,
  clampLimit,
  clampOffset,
  parseSearchQuery,
  parseSearchSort,
  parseSearchType,
} from "../src/modules/search/service.js";

describe("search input parsing (Phase 8)", () => {
  it("parses and trims queries, rejecting empty or oversized ones", () => {
    expect(parseSearchQuery("  quantum gardening  ")).toBe("quantum gardening");
    expect(() => parseSearchQuery("   ")).toThrow();
    expect(() => parseSearchQuery(undefined)).toThrow();
    expect(() => parseSearchQuery("x".repeat(201))).toThrow();
    expect(parseSearchQuery("x".repeat(200)).length).toBe(200);
  });

  it("validates type and sort values", () => {
    for (const t of SEARCH_TYPES) expect(parseSearchType(t)).toBe(t);
    expect(() => parseSearchType("bogus")).toThrow();
    expect(() => parseSearchType(undefined)).toThrow();
    expect(parseSearchSort(undefined)).toBe("relevance");
    for (const s of SEARCH_SORTS) expect(parseSearchSort(s)).toBe(s);
    expect(() => parseSearchSort("chaos")).toThrow();
  });

  it("clamps limit and offset", () => {
    expect(clampLimit(undefined)).toBe(20);
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(999)).toBe(50);
    expect(clampLimit("not-a-number")).toBe(20);
    expect(clampOffset(undefined)).toBe(0);
    expect(clampOffset(-5)).toBe(0);
    expect(clampOffset(999_999)).toBe(10_000);
  });
});
