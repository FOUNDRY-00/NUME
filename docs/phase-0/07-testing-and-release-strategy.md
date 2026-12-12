# NUME — Testing & Release Strategy

Version 0.1 (Phase 0)

## Test pyramid

| Layer | Tooling (baseline) | Scope | Gate |
|---|---|---|---|
| Unit | Vitest | Domain logic, ranking, policy engine, validators | ≥ 80% lines on domain modules |
| Integration | Vitest + ephemeral Postgres (testcontainers) | Module APIs against real DB, authz matrix, migrations | all green |
| API/Contract | Supertest + OpenAPI diff | REST contract, error codes, pagination | all green + no breaking diff |
| End-to-end | Playwright | Register → post → comment → vote → mod action | all green pre-release |
| Security | audit + secret scan + ZAP baseline + authz matrix | dependencies, headers, access control | no critical/high |
| Performance | k6 | read feeds, write votes, search under load | documented vs targets |
| Migration | CI applies all migrations up on fresh DB + snapshot | schema correctness | all green |

## CI pipeline

1. Lint + format check (ESLint, Prettier)
2. Typecheck + build (server, web, worker, packages)
3. Unit + integration tests (Postgres service container)
4. Migration validation
5. Dependency & secret scanning
6. Docker image build
7. (main only) E2E suite + artifact publish

## Release process

- Trunk-based, small PRs, required reviews, conventional commits, automated changelog.
- Semantic versioning; each release: release notes, migration notes, rollback plan.
- Environments: local (compose) → staging (prod-like, seeded) → production.
- DB migrations are expand/contract so the previous app version runs during rollback window.

## Definition of Done (per component)

Implemented · tests pass · authorization verified · failure behavior defined ·
observability where appropriate · docs updated · no critical defects · deployment compatibility validated.
