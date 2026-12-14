import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const suffix = randomBytes(4).toString("hex");
const base = {
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-17-0123456789",
};

d("verification token exposure (Phase 17)", () => {
  it("returns tokens in test/development but never in production", async () => {
    const testApp = buildServer({ ...base, NODE_ENV: "test" }).app;
    await testApp.ready();
    const dev = await testApp.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "tok_dev_" + suffix + "@example.com", username: "tokdev_" + suffix, password: "correct-horse-battery" },
    });
    expect(dev.statusCode).toBe(201);
    expect(dev.json().verificationToken).toBeTruthy();
    await testApp.close();

    const prodApp = buildServer({ ...base, NODE_ENV: "production" }).app;
    await prodApp.ready();
    const prod = await prodApp.inject({
      method: "POST", url: "/api/v1/auth/register",
      payload: { email: "tok_prod_" + suffix + "@example.com", username: "tokprod_" + suffix, password: "correct-horse-battery" },
    });
    expect(prod.statusCode).toBe(201);
    expect(prod.json().user.username).toBeTruthy();
    expect(prod.json().verificationToken).toBeUndefined();
    await prodApp.close();
  });
});
