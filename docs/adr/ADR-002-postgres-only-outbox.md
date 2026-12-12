# ADR-002: PostgreSQL-only persistence with transactional outbox

Status: Accepted (Phase 0)

Decision: PostgreSQL 16 is the only system of record. Domain events are written to an outbox table in the same transaction and dispatched by workers. Redis-compatible cache/queue is optional behind an abstraction with a Postgres-backed default.
Alternatives: external event bus (deferred until measured need).
