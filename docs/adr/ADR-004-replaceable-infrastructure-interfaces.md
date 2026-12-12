# ADR-004: All external capabilities behind NUME-owned interfaces

Status: Accepted (Phase 0)

Decision: storage, queue, cache, search, email, and payments are accessed only through internal interfaces with self-hosted defaults (local disk, Postgres queue, Postgres FTS, SMTP).
Rationale: sovereignty requirement; providers are replaceable without touching domain code.
