import { describe, expect, it } from "vitest";
import { isSubset, normalizeRedirectUris, normalizeTopics, normalizeWebhookUrl, parseScopes } from "../src/modules/oauth/public-api.js";

describe("oauth helpers (Phase 20)", () => {
  it("parses scopes with a read default", () => {
    expect(parseScopes(undefined)).toEqual(["read"]);
    expect(parseScopes("read write")).toEqual(["read", "write"]);
    expect(parseScopes(["notifications", "read", "read"])).toEqual(["notifications", "read"]);
    expect(() => parseScopes(["admin"])).toThrow();
  });

  it("checks subset relations", () => {
    expect(isSubset(["read"], ["read", "write"])).toBe(true);
    expect(isSubset(["read", "admin"], ["read"])).toBe(false);
  });

  it("normalizes redirect URIs", () => {
    expect(normalizeRedirectUris(["https://app.example/cb"])).toEqual(["https://app.example/cb"]);
    expect(normalizeRedirectUris(["http://localhost:3000/cb"])).toEqual(["http://localhost:3000/cb"]);
    expect(() => normalizeRedirectUris(["http://evil.example/cb"])).toThrow();
    expect(() => normalizeRedirectUris([])).toThrow();
    expect(() => normalizeRedirectUris(["https://a/", "https://b/", "https://c/", "https://d/", "https://e/", "https://f/"])).toThrow();
  });

  it("validates webhook URLs and topics", () => {
    expect(normalizeWebhookUrl("https://hooks.example/x")).toBe("https://hooks.example/x");
    expect(() => normalizeWebhookUrl("http://hooks.example/x")).toThrow();
    expect(normalizeTopics(undefined)).toEqual(["post.created", "comment.created"]);
    expect(() => normalizeTopics(["not.a.topic"])).toThrow();
  });
});
