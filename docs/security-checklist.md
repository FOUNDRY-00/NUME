# NUME Security Checklist

Living document (Phase 15). Each item names its evidence in code. Review
at every phase gate and before release (roadmap Phase 16).

## Identity & sessions

- [x] Passwords hashed with a memory-hard KDF and per-user salt (`modules/identity/passwords.ts`).
- [x] Session tokens are random, stored only as hashes, server-side revocable, 30-day TTL (`identity/service.ts`).
- [x] Cookies: HttpOnly, SameSite=Lax, Secure in production (`identity/routes.ts`).
- [x] TOTP MFA with encrypted-at-rest secrets (`identity/secretbox.ts`, `totp.ts`).
- [x] Email verification and password-reset tokens hashed, single-use, TTL-bound (`auth_tokens`).
- [x] No account enumeration on password recovery (uniform response).
- [x] Suspended/deleted accounts fail session validation and login immediately.

## Abuse & rate limiting

- [x] Login throttling per identifier (10 failures / 15 min, DB-backed).
- [x] Per-IP throttle on all `/api/v1/auth/*` endpoints, 240/min (`main.ts`).
- [x] Developer API keys limited per tier (minute window + daily quota, journaled).
- [ ] CAPTCHA/proof-of-work on registration floods (open-beta gate).

## Authorization

- [x] Community authority centralized (`communities.canModerate`); modules never read membership tables directly.
- [x] Platform staff separation (admin/staff roles) with admin action audit.
- [x] Media downloads owner- or visibility-gated; type enforced by magic bytes, not client MIME.

## Data protection

- [x] All secrets from environment; no credentials in the repo.
- [x] Self-hosted media and email; no third-party processors required.
- [x] GDPR-style export and account deletion (Phase 3).
- [x] Retention sweeps bound outbox, login attempts, sessions, tokens; audit log is append-only by design (ADR-007).
- [ ] Encryption at rest / disk-level (deployment phase, Phase 16 of roadmap).

## Platform & transport

- [x] Security headers on every response: nosniff, DENY framing, no-referrer, COOP; HSTS in production (`main.ts`).
- [x] Connection/keep-alive timeouts; 1 MiB default body limit; tighter limits for media uploads by type.
- [x] Dependency-minimal policy (zero runtime deps in `@nume/core`; CI `npm audit` gate).
- [x] Parameterized SQL everywhere; no string-interpolated user input in queries.
- [ ] TLS termination runbook (deployment phase).

## Observability & response

- [x] Structured logs, Prometheus metrics, DB-aware readiness probe.
- [x] Append-only audit log for auth, moderation and admin actions.
- [ ] Incident response runbook (Phase 16).
