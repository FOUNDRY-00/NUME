# NUME Production Readiness Review

Phase 16 deliverable. Signed off for **open beta**. Each area lists its
evidence in the repository; open pre-GA items are explicit.

## Review summary

| Area | Status | Evidence |
|---|---|---|
| Identity & auth | Pass | Argon-class password KDF, hashed session tokens, TOTP MFA, recovery flows, no account enumeration |
| Authorization | Pass | Central community authority (`canModerate`), platform roles, module-boundary rule |
| Data model | Pass | 14 forward-only migrations, transactional, tracked in `schema_migrations` |
| Outbox reliability | Pass | Transactional outbox, `FOR UPDATE SKIP LOCKED` dispatch |
| Email delivery | Pass | SMTPS transport with dot-stuffing, journal, retry with exponential backoff (5 attempts), rescuer loop |
| Moderation & audit | Pass | Reports/actions/appeals with reversible decisions, append-only audit log |
| Media | Pass | Magic-byte verification, size limits, owner-gated downloads, self-hosted volume |
| Admin tooling | Pass | Stats, user admin, settings gate, tier management; all audited |
| Developer API | Pass | Hashed keys, rate tiers, usage journal, per-IP auth throttle |
| Hardening | Pass | Security headers, HSTS in production, timeouts, retention sweeps |
| Observability | Pass | Structured logs, Prometheus metrics, DB-aware readiness, load-test harness |
| CI | Pass | format, lint, typecheck, build, tests (with Postgres service), audit, docker build |

## Known gaps before GA

1. ~~Web client~~ Closed in Phase 17: a zero-dependency accessible web client
   ships with the server, and verification/reset tokens are no longer returned
   in production (test/development keeps the convenience).
2. Federation, E2E-encrypted messaging: out of scope for v1 (roadmap).
3. Billing integration beyond rate tiers (plans, invoicing, webhooks).
4. Shared-store rate limiting for multi-node deployments.
5. Thumbnails/transcoding, virus scanning, avatar wiring in the media pipeline.
6. Incident-response runbook and on-call rotation (operator task).

## Sign-off

- Phase 16 review conducted against `docs/phase-0/08-roadmap.md` exit criteria:
  beta readiness, audits (checklist in `docs/security-checklist.md`), reliability
  (retry/backoff, retention, graceful shutdown, load harness).
- Result: **ready for open beta** on a single self-hosted node.
