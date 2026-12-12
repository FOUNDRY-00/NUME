import { describe, expect, it } from "vitest";
import { parseVoteValue } from "../src/modules/voting/service.js";

describe("parseVoteValue", () => {
  it("accepts -1, 0, 1 (numbers and numeric strings)", () => {
    expect(parseVoteValue(1)).toBe(1);
    expect(parseVoteValue(-1)).toBe(-1);
    expect(parseVoteValue(0)).toBe(0);
    expect(parseVoteValue("1")).toBe(1);
  });

  it("rejects anything else (clients never send authoritative scores)", () => {
    expect(() => parseVoteValue(2)).toThrow(/-1, 0 or 1/);
    expect(() => parseVoteValue("up")).toThrow(/-1, 0 or 1/);
    expect(() => parseVoteValue(undefined)).toThrow(/-1, 0 or 1/);
  });
});
