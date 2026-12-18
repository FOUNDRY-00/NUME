import { describe, expect, it } from "vitest";
import { buildServer } from "../src/main.js";

const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-15-0123456789",
};

describe("platform hardening (Phase 15)", () => {
  it("sends baseline security headers on every response", async () => {
    const { app } = buildServer(env);
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/healthz" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res.headers["permissions-policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(res.headers["strict-transport-security"]).toBeUndefined(); // production only
    await app.close();
  });

  it("exposes operational mode on /api/v1/status", async () => {
    const { app } = buildServer({ ...env, DATABASE_URL: "" });
    await app.ready();
    const res = await app.inject({ method: "GET", url: "/api/v1/status" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, dbConfigured: false, mode: "no-db" });
    await app.close();
  });

  it("blocks cross-origin cookie-authenticated mutations while allowing same-origin", async () => {
    const { app } = buildServer({ ...env, PUBLIC_BASE_URL: "https://nume.example" });
    await app.ready();

    const crossOrigin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        cookie: "nume_session=fake-session",
        origin: "https://evil.example",
        host: "nume.example",
      },
    });
    expect(crossOrigin.statusCode).toBe(403);

    const crossSiteFetch = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        cookie: "nume_session=fake-session",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(crossSiteFetch.statusCode).toBe(403);

    const sameOrigin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        cookie: "nume_session=fake-session",
        origin: "https://nume.example",
        host: "nume.example",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(sameOrigin.statusCode).not.toBe(403);

    await app.close();
  });

  it("throttles auth endpoints per IP after the window limit", async () => {
    const { app } = buildServer(env);
    await app.ready();
    let tooMany = 0;
    for (let i = 0; i < 242; i++) {
      const res = await app.inject({ method: "GET", url: "/api/v1/auth/verify-email?token=probe" });
      if (res.statusCode === 429) tooMany += 1;
    }
    expect(tooMany).toBeGreaterThan(0);
    await app.close();
  });
});
