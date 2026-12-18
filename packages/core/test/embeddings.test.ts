import { describe, expect, it } from "vitest";
import {
  cosineSimilarity,
  embedText,
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  tokenizeText,
  toPgVector,
} from "../src/embeddings.js";

describe("hashing embeddings (Phase 19)", () => {
  it("produces unit vectors of the configured dimension", () => {
    const v = embedText("quantum gardening compost");
    expect(v.length).toBe(EMBEDDING_DIM);
    const norm = Math.sqrt(v.reduce((acc, x) => acc + x * x, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it("is deterministic and order-insensitive over tokens", () => {
    expect(embedText("alpha beta gamma")).toEqual(embedText("gamma beta alpha"));
    expect(embedText("soil life")).toEqual(embedText("soil life"));
  });

  it("ranks related text above unrelated text", () => {
    const base = embedText("quantum gardening compost and soil life");
    const near = embedText("gardening compost soil");
    const far = embedText("astronaut rocket launch mars");
    expect(cosineSimilarity(base, near)).toBeGreaterThan(cosineSimilarity(base, far));
  });

  it("gives the zero vector for empty or stopword-only input", () => {
    expect(embedText("").every((x) => x === 0)).toBe(true);
    expect(embedText("the and of").every((x) => x === 0)).toBe(true);
    expect(cosineSimilarity(embedText(""), embedText("anything"))).toBe(0);
  });

  it("formats a pgvector literal", () => {
    const sample = new Array<number>(EMBEDDING_DIM).fill(0);
    sample[0] = 0.1;
    sample[1] = -0.2;
    const literal = toPgVector(sample);
    expect(literal.startsWith("[0.100000,-0.200000,")).toBe(true);
    expect(() => toPgVector([1, 2])).toThrow();
  });

  it("drops stopwords and degenerate tokens", () => {
    expect(tokenizeText("The A gardening!")).toEqual(["gardening"]);
    expect(tokenizeText("co2 don't x hypercalifragilistic")).toEqual(["co2", "don't"]);
  });

  it("exposes a stable model identifier", () => {
    expect(EMBEDDING_MODEL).toBe("nume-hash-1");
  });
});
