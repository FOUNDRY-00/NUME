# Security Policy

## Reporting

Report vulnerabilities privately to the maintainers (GitHub Security Advisories on this repository).
Do not open public issues for security problems.

## Scope

- `apps/server` (API, auth, authorization), `apps/worker`, `apps/web`, deployment scripts.

## Handling

- Critical/high: fix + release within 7 days of triage.
- All fixes get a regression test and a note in release notes.

## Baseline (enforced by review + CI)

- Argon2id password hashing; no plaintext credentials anywhere.
- Parameterized SQL only. Secrets from environment only. Log redaction for tokens and emails.
- Deny-by-default authorization; every admin action audited.
See `docs/phase-0/06-security-threat-model.md` for the full threat model.
