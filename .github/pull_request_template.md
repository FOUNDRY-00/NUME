## What

<!-- One or two sentences. Link the tracking issue: Fixes #NN -->

## Why

<!-- The problem or stub this closes. Reference docs/known-limitations.md entries. -->

## Checklist

- [ ] `npm run typecheck && npm run lint` pass
- [ ] Tests added/updated (unit; DB integration where touched)
- [ ] Migration added for schema changes (forward-only, N+1 independent of N)
- [ ] docs/known-limitations.md and README phase status updated
- [ ] Runtime kill switch / platform_config gate for any behavior change
- [ ] No secrets in code, logs, or test fixtures
