import { describe, expect, it } from "vitest";
import { parseRankParams, rankExpression } from "../src/modules/feeds/service.js";

describe("rank params", () => {
  it("applies documented defaults", () => {
    expect(parseRankParams(undefined)).toEqual({ wVote: 1, wComment: 2, gravity: 1.5 });
    expect(parseRankParams({ wVote: 2, wComment: 3, gravity: 1.2 })).toEqual({ wVote: 2, wComment: 3, gravity: 1.2 });
  });

  it("rejects unsafe configs", () => {
    expect(() => parseRankParams({ gravity: 0 })).toThrow(/gravity/);
    expect(() => parseRankParams({ gravity: 50 })).toThrow(/gravity/);
    expect(() => parseRankParams({ wVote: -1 })).toThrow(/wVote/);
  });
});

describe("rankExpression", () => {
  it("builds a parameterized SQL expression", () => {
    const sql = rankExpression({ wVote: 1, wComment: 2, gravity: 1.5 });
    expect(sql).toContain("p.score_cached * 1");
    expect(sql).toContain("p.comment_count_cached * 2");
    expect(sql).toContain("power(");
    expect(sql).toContain("+ 2, 1.5)");
  });
});
