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
- [x] Proof-of-work challenge option on registration (`GET /api/v1/auth/pow-status`, `pow-challenge`).

## Authorization

- [x] Community authority centralized (`communities.canModerate`); modules never read membership tables directly.
- [x] Platform staff separation (admin/staff roles) with admin action audit.
- [x] Media downloads owner- or visibility-gated; type enforced by magic bytes, not client MIME; served with `sandbox` CSP.

## Data protection

- [x] All secrets from environment; no credentials in the repo; `APP_SECRET` strength enforced in production.
- [x] Self-hosted media and email; no third-party processors required.
- [x] GDPR-style export and account deletion (Phase 3).
- [x] Retention sweeps bound outbox, login attempts, sessions, tokens; audit log is append-only by design (ADR-007).
- [ ] Encryption at rest / disk-level (operator infrastructure responsibility).

## Platform & transport

- [x] Security headers on every response: nosniff, DENY framing, no-referrer, COOP, CSP, Permissions-Policy; HSTS in production (`main.ts`).
- [x] CSRF Origin / Referer / Sec-Fetch-Site verification on cookie-authenticated mutations (`main.ts`).
- [x] Connection/keep-alive timeouts; 1 MiB default body limit; tighter limits for media uploads by type and `max_upload_mb`.
- [x] Dependency-minimal policy (`npm audit` gate in CI).
- [x] Parameterized SQL everywhere; no string-interpolated user input in queries.
- [x] Caddy proxy config with TLS automation and private-range `/metrics` restriction (`infra/docker/Caddyfile`).

## Observability & response

- [x] Structured logs, Prometheus metrics, DB-aware readiness probe.
- [x] Append-only audit log for auth, moderation and admin actions.
- [ ] Incident response runbook (Phase 16).
