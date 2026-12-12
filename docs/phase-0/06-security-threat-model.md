# NUME — Security Threat Model & Privacy Baseline

Version 0.1 (Phase 0). Method: STRIDE per trust boundary. Standard: OWASP ASVS L1 subset, L2 for auth.

## Trust boundaries

1. Internet ↔ Reverse proxy
2. Proxy ↔ NUME app
3. Web app (untrusted client) ↔ API
4. App ↔ PostgreSQL / storage / workers
5. Platform admins ↔ Community moderators (authority separation)

## Threats & controls

| # | Threat | STRIDE | Controls |
|---|--------|--------|----------|
| T1 | Credential stuffing / brute force | S | Argon2id hashing, per-account + per-IP rate limits, MFA, breach-password denylist, generic error messages |
| T2 | Session theft | S,T | httpOnly + Secure + SameSite=Lax cookies, rotating session tokens (hashed at rest), re-auth for sensitive ops, session revocation UI |
| T3 | CSRF | T | SameSite cookies + CSRF tokens on state-changing web requests; no CORS wildcard |
| T4 | XSS via user content | T | Strict output encoding, no raw HTML by default, CSP (default-src 'self'), no inline scripts |
| T5 | SQL injection | T | Parameterized queries only; lint rule + review gate |
| T6 | SSRF via link previews/media fetch | I | Scheme allowlist, DNS/IP checks (no private ranges), fetch workers only, size caps |
| T7 | Malicious uploads | T,I | MIME sniffing vs declared type, re-encode images, video transcode, ClamAV hook, separate serving origin |
| T8 | Vote/ranking manipulation | S,R | Server-authoritative votes, unique (user,target) constraint, rate limits, vote-event ledger, anomaly heuristics |
| T9 | Spam / abuse | R | New-account throttles, content heuristics, moderator queues, platform ban, appeal path |
| T10 | Privilege escalation | E | Central RBAC policy engine, resource-level checks, deny-by-default tests, community vs platform authority separation |
| T11 | Data exposure in private communities | I | Mandatory visibility filter at query layer; non-member gets 404 for private content (integration tested) |
| T12 | Insider/misuse of admin | E,R | All admin ops audited (append-only), least-privilege DB roles |
| T13 | DoS | D | Proxy rate limiting, body limits, pagination caps, queue backpressure, cache |
| T14 | Secret leakage | I | Secrets from environment/secret store only; repo scan in CI; log redaction |

## Cryptography & data protection

- TLS 1.2+ in transit; Argon2id passwords; tokens/keys hashed at rest; MFA secrets AES-256-GCM.
- Encrypted backups; keys documented in deployment guide.
- Privacy: self-serve data export, deletion with retention windows, minimal PII, privacy policy artifact in Phase 3.

## Verification

- Authorization test suite (per-role matrix) in CI; dependency and container scanning in CI.
- Pre-release: ASVS L1 walkthrough, pen-test script, secrets scan, backup/restore drill.
