import { describe, expect, it } from "vitest";
import { buildDiff, validatePostInput } from "../src/modules/content/service.js";
import { extractMentions } from "../src/modules/discussion/service.js";

describe("post validation", () => {
  it("accepts valid text, link and poll posts", () => {
    expect(() => validatePostInput({ type: "text", title: "Hello", body: "World" })).not.toThrow();
    expect(() => validatePostInput({ type: "link", title: "Link", url: "https://example.com" })).not.toThrow();
    expect(() => validatePostInput({ type: "poll", title: "Poll", pollOptions: ["a", "b"] })).not.toThrow();
  });

  it("rejects invalid inputs", () => {
    expect(() => validatePostInput({ type: "text", title: "", body: "x" })).toThrow(/Title/);
    expect(() => validatePostInput({ type: "text", title: "T", body: "  " })).toThrow(/body/);
    expect(() => validatePostInput({ type: "link", title: "T", url: "http://insecure.com" })).toThrow(/https/);
    expect(() => validatePostInput({ type: "link", title: "T", url: "ftp://x" })).toThrow(/https/);
    expect(() => validatePostInput({ type: "poll", title: "T", pollOptions: ["only"] })).toThrow(/2 and 10/);
    expect(() => validatePostInput({ type: "image", title: "T" })).toThrow(/media/i);
  });
});

describe("buildDiff", () => {
  it("records changed fields only", () => {
    const diff = buildDiff({ title: "a", body: "b" }, { title: "c", body: "b" });
    expect(Object.keys(diff)).toEqual(["title"]);
    expect(diff.title).toEqual({ from: "a", to: "c" });
  });
});

describe("extractMentions", () => {
  it("finds unique mentions and ignores invalid ones", () => {
    expect(extractMentions("hi @alice and @bob_1, cc @alice")).toEqual(["alice", "bob_1"]);
    expect(extractMentions("no mentions here")).toEqual([]);
    expect(extractMentions("@ab @someone")).toEqual(["someone"]);
  });
});
