import { describe, expect, it } from "vitest";
import { applyLocal, converges, mergeRegisters, ZERO_REGISTER, type LwwRegister } from "../src/index.js";

const reg = (value: string, lamport: number, replicaId: string, timestampMs: number): LwwRegister => ({
  value, lamport, replicaId, timestampMs,
});

describe("CRDT LWW register (Phase 25)", () => {
  it("starts from the zero register and increments the lamport clock locally", () => {
    const a = applyLocal(ZERO_REGISTER, "hello", "replica-a", 100);
    expect(a).toEqual({ value: "hello", lamport: 1, replicaId: "replica-a", timestampMs: 100 });
    const b = applyLocal(a, "hello world", "replica-a", 200);
    expect(b.lamport).toBe(2);
  });

  it("higher lamport wins regardless of merge order", () => {
    const a = reg("from-a", 5, "replica-a", 100);
    const b = reg("from-b", 7, "replica-b", 50);
    expect(mergeRegisters(a, b).value).toBe("from-b");
    expect(mergeRegisters(b, a).value).toBe("from-b");
  });

  it("breaks lamport ties by timestamp, then replicaId", () => {
    const a = reg("a", 5, "replica-a", 200);
    const b = reg("b", 5, "replica-b", 100);
    expect(mergeRegisters(a, b).value).toBe("a");
    const c = reg("c", 5, "replica-z", 100);
    expect(mergeRegisters(b, c).value).toBe("c");
  });

  it("converges any set of replicas to one identical register", () => {
    const states = [reg("x", 1, "r1", 10), reg("y", 9, "r2", 5), reg("z", 9, "r3", 5), reg("w", 2, "r4", 99)];
    const forward = converges(states);
    const backward = converges([...states].reverse());
    expect(forward).toEqual(backward);
    expect(forward.replicaId).toBe("r3");
  });
});
