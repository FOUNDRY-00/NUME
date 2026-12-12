# ADR-007: Soft delete plus retention policy engine

Status: Accepted (Phase 0)

Decision: user-generated content is soft-deleted (status transitions); a retention engine performs final purge per platform_config. audit_log and outbox are append-only.
Rationale: moderation/audit needs and privacy compliance.
