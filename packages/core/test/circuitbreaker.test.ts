import { describe, expect, it, vi } from "vitest";
import { BreakerOpenError, createCircuitBreaker, createResilientPool } from "../src/index.js";

describe("circuit breaker (Phase 23)", () => {
  it("stays closed while calls succeed", async () => {
    const breaker = createCircuitBreaker({ threshold: 2 });
    await breaker.execute(async () => 1);
    expect(breaker.state).toBe("closed");
  });

  it("opens after the failure threshold and fails fast", async () => {
    const breaker = createCircuitBreaker({ threshold: 2, resetTimeoutMs: 60000 });
    const boom = async () => {
      throw new Error("db down");
    };
    await expect(breaker.execute(boom)).rejects.toThrow("db down");
    await expect(breaker.execute(boom)).rejects.toThrow("db down");
    expect(breaker.state).toBe("open");
    await expect(breaker.execute(async () => 1)).rejects.toBeInstanceOf(BreakerOpenError);
  });

  it("half-opens after the reset timeout and re-closes on success", async () => {
    const breaker = createCircuitBreaker({ threshold: 1, resetTimeoutMs: 10 });
    await expect(breaker.execute(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(breaker.state).toBe("open");
    await new Promise((r) => setTimeout(r, 20));
    await expect(breaker.execute(async () => "ok")).resolves.toBe("ok");
    expect(breaker.state).toBe("closed");
  });

  it("re-opens immediately when the half-open probe fails", async () => {
    const breaker = createCircuitBreaker({ threshold: 1, resetTimeoutMs: 10 });
    await expect(breaker.execute(async () => { throw new Error("x"); })).rejects.toThrow("x");
    await new Promise((r) => setTimeout(r, 20));
    await expect(breaker.execute(async () => { throw new Error("y"); })).rejects.toThrow("y");
    expect(breaker.state).toBe("open");
    await expect(breaker.execute(async () => 1)).rejects.toBeInstanceOf(BreakerOpenError);
  });

  it("resilient pool fails fast without hitting the database", async () => {
    let calls = 0;
    const stub = {
      query: async () => {
        calls += 1;
        throw new Error("db down");
      },
      connect: async () => ({}),
      end: async () => undefined,
    };
    const breaker = createCircuitBreaker({ threshold: 2, resetTimeoutMs: 60000 });
    const pool = createResilientPool(stub as never, breaker);
    await expect(pool.query("SELECT 1")).rejects.toThrow("db down");
    await expect(pool.query("SELECT 1")).rejects.toThrow("db down");
    const before = calls;
    await expect(pool.query("SELECT 1")).rejects.toBeInstanceOf(BreakerOpenError);
    expect(calls).toBe(before);
  });
});
