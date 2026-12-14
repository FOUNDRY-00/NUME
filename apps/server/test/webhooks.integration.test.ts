import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createWebhookDispatcher, verifyWebhookSignature, WEBHOOK_SIGNATURE_HEADER } from "@nume/core";
import { createWebhookOutboxHandlers } from "../../worker/src/webhooks.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;
const env = {
  NODE_ENV: "test",
  PORT: "0",
  LOG_LEVEL: "error",
  DATABASE_URL: process.env.DATABASE_URL ?? "",
  APP_SECRET: "test-secret-for-phase-20b-01234567",
};
const suffix = randomBytes(4).toString("hex");
let cookie = "";
let okHookId = "";
let okSecret = "";
let failHookId = "";

async function setupUser(prefix: string) {
  const { app } = buildServer(env);
  await app.ready();
  const username = prefix + "_" + suffix;
  const email = username + "@example.com";
  const password = "correct-horse-battery";
  const reg = await app.inject({ method: "POST", url: "/api/v1/auth/register", payload: { email, username, password } });
  expect(reg.statusCode).toBe(201);
  const { verificationToken } = reg.json();
  await app.inject({ method: "GET", url: "/api/v1/auth/verify-email?token=" + encodeURIComponent(verificationToken) });
  const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { identifier: email, password } });
  expect(login.statusCode).toBe(200);
  await app.close();
  return { cookie: String(login.headers["set-cookie"]).split(";")[0] ?? "" };
}

d("webhooks (Phase 20)", () => {
  beforeAll(async () => {
    const user = await setupUser("ops");
    cookie = user.cookie;
    const { app } = buildServer(env);
    await app.ready();
    const ok = await app.inject({
      method: "POST", url: "/api/v1/me/webhooks", headers: { cookie },
      payload: { url: "https://hooks-ok.example/nume", topics: ["post.created"] },
    });
    expect(ok.statusCode).toBe(201);
    okHookId = ok.json().id;
    okSecret = ok.json().secret;
    const fail = await app.inject({
      method: "POST", url: "/api/v1/me/webhooks", headers: { cookie },
      payload: { url: "https://hooks-fail.example/nume", topics: ["post.created"] },
    });
    failHookId = fail.json().id;

    const bad = await app.inject({
      method: "POST", url: "/api/v1/me/webhooks", headers: { cookie },
      payload: { url: "http://insecure.example/nume", topics: ["post.created"] },
    });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });

  it("signs deliveries with the webhook secret and journals success", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    const handlers = createWebhookOutboxHandlers(pool);
    await handlers["post.created"]({ id: "e1", topic: "post.created", payload: { postId: "00000000-0000-0000-0000-000000000000" }, createdAt: new Date() });

    const captured: { url: string; headers: Record<string, string>; body: string }[] = [];
    const dispatcher = createWebhookDispatcher(pool, async (url, headers, body) => {
      captured.push({ url, headers, body });
      const okCall = url.includes("hooks-ok");
      return { ok: okCall, status: okCall ? 200 : 500, error: okCall ? undefined : "simulated failure" };
    });
    const delivered = await dispatcher.dispatchDue(10);
    expect(delivered).toBe(1);
    expect(captured.length).toBe(2);

    const okHit = captured.find((c) => c.url === "https://hooks-ok.example/nume");
    expect(okHit).toBeTruthy();
    expect(verifyWebhookSignature(okSecret, okHit.body, okHit.headers[WEBHOOK_SIGNATURE_HEADER])).toBe(true);
    expect(okHit.headers["X-NUME-Topic"]).toBe("post.created");

    // success is journaled; failure is scheduled for retry with backoff
    const okList = await app.inject({ method: "GET", url: "/api/v1/me/webhooks/" + okHookId + "/deliveries", headers: { cookie } });
    const okDelivery = okList.json().deliveries[0];
    expect(okDelivery.status).toBe("delivered");
    expect(okDelivery.attempts).toBe(1);

    const failList = await app.inject({ method: "GET", url: "/api/v1/me/webhooks/" + failHookId + "/deliveries", headers: { cookie } });
    const failDelivery = failList.json().deliveries[0];
    expect(failDelivery.status).toBe("failed");
    expect(failDelivery.attempts).toBe(1);
    expect(new Date(failDelivery.nextAttemptAt).getTime()).toBeGreaterThan(Date.now() + 1000);
    await app.close();
  });

  it("lets owners delete webhooks", async () => {
    const { app, pool } = buildServer(env);
    await app.ready();
    const temp = await app.inject({
      method: "POST", url: "/api/v1/me/webhooks", headers: { cookie },
      payload: { url: "https://hooks-temp.example/nume", topics: ["user.followed"] },
    });
    const tempId = temp.json().id;
    const del = await app.inject({ method: "DELETE", url: "/api/v1/me/webhooks/" + tempId, headers: { cookie } });
    expect(del.statusCode).toBe(200);
    const gone = await pool.query("SELECT 1 FROM webhooks WHERE id = $1", [tempId]);
    expect(gone.rows.length).toBe(0);
    await app.close();
  });
});
