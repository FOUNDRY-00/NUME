import { describe, expect, it } from "vitest";
import { buildServer } from "../src/main.js";

const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  APP_SECRET: "test-secret-for-phase-17-0123456789",
};

describe("web client hosting (Phase 17)", () => {
  it("serves the SPA shell with security headers", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.body).toContain("NUME");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    await app.close();
  });

  it("serves static assets with correct content types", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const js = await app.inject({ method: "GET", url: "/app.js" });
    expect(js.statusCode).toBe(200);
    expect(js.headers["content-type"]).toContain("text/javascript");
    const css = await app.inject({ method: "GET", url: "/styles.css" });
    expect(css.statusCode).toBe(200);
    expect(css.headers["content-type"]).toContain("text/css");
    await app.close();
  });

  it("rejects unknown and traversal-like filenames", async () => {
    const { app } = buildServer(env);
    await app.ready();
    expect((await app.inject({ method: "GET", url: "/nope.js" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/%2e%2e%2fetc%2fpasswd" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/..%2Fetc%2Fpasswd" })).statusCode).toBe(404);
    await app.close();
  });

  it("keeps API routes winning over the static catch-all", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const health = await app.inject({ method: "GET", url: "/healthz" });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBeTruthy();
    await app.close();
  });
});
