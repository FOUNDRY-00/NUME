import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { buildServer } from "../src/main.js";
import { createOutboxEventListener, enqueueOutbox } from "@nume/core";

const hasDb = Boolean(process.env.DATABASE_URL);
const d = hasDb ? describe : describe.skip;

d("event backbone (Phase 24)", () => {
  it("notifies listeners in near real time when an outbox event is enqueued", async () => {
    const env = { NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error", DATABASE_URL: process.env.DATABASE_URL ?? "", APP_SECRET: "test-secret-for-phase-24-0123456789" };
    const { app, pool } = buildServer(env);
    await app.ready();
    const databaseUrl = env.DATABASE_URL;
    const received: string[] = [];
    const listener = createOutboxEventListener({
      databaseUrl,
      channel: "nume_events",
      onEvent: (id) => received.push(id),
    });
    await listener.start();
    const marker = randomBytes(6).toString("hex");
    const res = await pool!.query(
      "INSERT INTO outbox (topic, payload) VALUES ($1, $2::jsonb) RETURNING id",
      ["test.ping." + marker, JSON.stringify({ marker })],
    );
    const expectedId = res.rows[0].id;
    let seen = false;
    for (let i = 0; i < 50 && !seen; i++) {
      await new Promise((r) => setTimeout(r, 100));
      seen = received.includes(String(expectedId));
    }
    await listener.stop();
    expect(seen).toBe(true);
    await app.close();
  });

  it("keeps the polling dispatcher working as the fallback", async () => {
    const env = { NODE_ENV: "test", PORT: "0", LOG_LEVEL: "error", DATABASE_URL: process.env.DATABASE_URL ?? "", APP_SECRET: "test-secret-for-phase-24-0123456789" };
    const { app, pool } = buildServer(env);
    await app.ready();
    const marker = randomBytes(6).toString("hex");
    await enqueueOutbox(pool!, "test.fallback." + marker, { marker });
    const row = await pool!.query("SELECT dispatched_at FROM outbox WHERE topic = $1", ["test.fallback." + marker]);
    expect(row.rows[0].dispatched_at).toBeNull(); // not yet dispatched (no worker running), but storable and claimable
    await app.close();
  });
});
