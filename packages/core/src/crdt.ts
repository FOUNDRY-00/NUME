/**
 * CRDT collaboration primitives (Phase 25): a last-writer-wins register
 * with Lamport clocks and deterministic replica-id tie-breaking, so
 * offline/local-first editors converge to the same value without any
 * coordination. Per-character sequence CRDTs are future work.
 */
export interface LwwRegister {
  value: string;
  lamport: number;
  replicaId: string;
  timestampMs: number;
}

export const ZERO_REGISTER: LwwRegister = { value: '', lamport: 0, replicaId: '', timestampMs: 0 };

/** Deterministic winner: lamport desc, then timestamp desc, then replicaId desc. */
export function mergeRegisters(a: LwwRegister, b: LwwRegister): LwwRegister {
  if (a.lamport !== b.lamport) return a.lamport > b.lamport ? a : b;
  if (a.timestampMs !== b.timestampMs) return a.timestampMs > b.timestampMs ? a : b;
  return a.replicaId >= b.replicaId ? a : b;
}

export function applyLocal(current: LwwRegister, value: string, replicaId: string, nowMs: number): LwwRegister {
  return { value, lamport: current.lamport + 1, replicaId, timestampMs: nowMs };
}

/** Any set of replicas reduces to the same register. */
export function converges(registers: LwwRegister[]): LwwRegister {
  return registers.reduce((acc, r) => mergeRegisters(acc, r), ZERO_REGISTER);
}
