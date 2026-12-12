# ADR-001: Modular monolith in TypeScript/Node.js

Status: Accepted (Phase 0)

Decision: single deployable NestJS-style modular monolith in TypeScript on Node.js 22, plus separate worker processes.
Alternatives: microservices (rejected: premature complexity), Rust/Go (rejected for v1: iteration speed and single-language stack outweigh raw throughput; revisit trigger: Phase 7 benchmarks showing hot-path saturation that cannot be fixed by indexing/caching).
