# Contributing to NUME

## Ground rules

1. **Module boundaries are law.** Cross-module access only through a module's `public-api.ts`. No direct SQL against another module's tables.
2. **No feature ships without tests, authorization checks, and documentation** (Definition of Done in `docs/phase-0/07-testing-and-release-strategy.md`).
3. **No new dependency without an ADR-level justification** (license, maintenance, security risk).
4. **Server-authoritative values.** Never trust client-submitted scores, counts, or computed fields.
5. **No secrets in source.** Configuration comes from environment variables only.

## Workflow

- Trunk-based development; all changes via PR to `main`; CI must be green.
- Conventional commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- PR template includes a DoD checklist.

## Code standards

- TypeScript strict mode; no `any` without a justification comment.
- Prettier + ESLint enforced by CI.
- Errors: typed error codes from the shared error module; no silent catches.
- Public functions documented; failure behavior explicit.

## Testing expectations

- Unit tests for domain logic (Vitest).
- Integration tests against ephemeral Postgres for persistence/authorization.
- Every phase adds to the authorization test matrix (deny-by-default).
