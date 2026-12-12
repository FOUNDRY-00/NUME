# ADR-006: Postgres full-text search first

Status: Accepted (Phase 0)

Decision: v1 search uses PostgreSQL tsvector. The search module interface permits swapping in a self-hosted engine (e.g., Meilisearch/OpenSearch) without changing callers.
Rationale: no mandatory external dependency; simplicity.
