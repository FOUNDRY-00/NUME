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
| Media | Pass | Magic-byte verification, runtime size limits, sharp aspect-preserving thumbnails, sandboxed CSP, owner-gated downloads |
| Admin tooling | Pass | Stats, user admin, settings gate, tier management, email suppressions; all audited |
| Developer API | Pass | Hashed keys, rate tiers, usage journal, per-IP auth throttle |
| Hardening | Pass | Security headers, CSP, Permissions-Policy, CSRF Origin/Sec-Fetch-Site checks, HSTS in production, timeouts, retention sweeps |
| Observability | Pass | Structured logs, Prometheus metrics (private-range gated in Caddy), DB-aware readiness, `/api/v1/status`, load-test harness |
| CI | Pass | format, lint, typecheck, build, tests (with Postgres service), audit, docker build |

## Known gaps before GA

1. ~~Web client~~ Closed in Phase 17 & finalized: zero-dependency accessible web client ships with the server, supports feeds, community creation, composer/polls/media, drafts, moderation, MFA/API-key settings, and admin console; verification/reset tokens are never returned in production.
2. Federation, E2E-encrypted messaging: out of scope for v1 (roadmap).
3. Billing integration beyond rate tiers (plans, invoicing, webhooks).
4. Shared-store rate limiting is backed by `shared_kv` in Postgres; dedicated Redis/multi-region workers remain future work.
5. ~~Thumbnails~~ Closed: `sharp` generates real aspect-preserving PNG thumbnails; external ClamAV daemon integration (beyond built-in heuristic malware scanning) remains an operator enhancement.
6. Incident-response runbook and on-call rotation (operator task).

## Sign-off

- Production readiness review updated against `docs/phase-0/08-roadmap.md` exit criteria:
  security hardening, real thumbnail transcoding, email suppression/bounce handling, reliable Docker/Caddy packaging, and full test/build verification.
- Result: **production ready** for single-node self-hosted deployment (and multi-instance web behind a load balancer with Postgres `shared_kv` and shared media volume).
