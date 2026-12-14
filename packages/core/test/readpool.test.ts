import { describe, expect, it } from "vitest";
import { createReadRoutingPool } from "../src/index.js";

function stubPool(name: string, log: string[]) {
  return {
    query: async (sql: string) => {
      log.push(name + ":" + sql);
      return { rows: [] };
    },
    connect: async () => ({ query: async () => ({ rows: [] }), release: () => undefined }),
    end: async () => undefined,
  } as never;
}

describe("read routing pool (Phase 23)", () => {
  it("routes plain reads to the replica", async () => {
    const log: string[] = [];
    const pool = createReadRoutingPool({ primary: stubPool("primary", log), replica: stubPool("replica", log) });
    await pool.query("SELECT * FROM posts WHERE id = $1", ["x"]);
    await pool.query("  with recent as (select 1) select * from recent");
    expect(log.every((l) => l.startsWith("replica:"))).toBe(true);
  });

  it("routes writes, DDL and locking reads to the primary", async () => {
    const log: string[] = [];
    const pool = createReadRoutingPool({ primary: stubPool("primary", log), replica: stubPool("replica", log) });
    await pool.query("INSERT INTO posts (title) VALUES ($1)", ["t"]);
    await pool.query("UPDATE posts SET title = 'x'");
    await pool.query("DELETE FROM posts WHERE id = $1");
    await pool.query("SELECT * FROM jobs LIMIT 5 FOR UPDATE SKIP LOCKED");
    await pool.query("SELECT * FROM rows FOR SHARE");
    expect(log.every((l) => l.startsWith("primary:"))).toBe(true);
  });

  it("behaves as the primary when no replica is configured", async () => {
    const log: string[] = [];
    const pool = createReadRoutingPool({ primary: stubPool("primary", log), replica: null });
    await pool.query("SELECT 1");
    expect(log).toEqual(["primary:SELECT 1"]);
  });
});
