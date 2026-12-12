# NUME — Build Roadmap & Risk Register

Version 0.1 (Phase 0)

## Phase plan (each phase ends with working, tested software)

| Phase | Scope | Exit criteria |
|---|---|---|
| 0 | Requirements, architecture, threat model, roadmap, risks | Docs approved (done) |
| 1 | Repo scaffold, monorepo tooling, coding standards, CI, dev containers | CI green on main with real vertical template |
| 2 | DB foundations, migrations, config, logging, errors, outbox, health | Migration tooling demonstrated; observability wired |
| 3 | Identity, auth (sessions, MFA), profiles, privacy, data export | Full authz test suite green; E2E register/login |
| 4 | Communities, membership, roles, permissions | Private-community access tests green |
| 5 | Posts, comments, threads, drafts, lifecycle | Content E2E green |
| 6 | Voting, scoring, reputation | Concurrency tests prove vote integrity |
| 7 | Feed engine + ranking configs | Ranking configurable via platform_config; benchmarks recorded |
| 8 | Search + discovery + trending | Postgres FTS meets query targets |
| 9 | Moderation, reports, bans, appeals, audit | Full mod lifecycle E2E |
| 10 | Notifications + messaging | Outbox-driven delivery proven; retention job |
| 11 | Media pipeline, storage abstraction | Upload security tests green |
| 12 | Admin console, analytics, feature flags | Admin ops fully audited |
| 13 | Monetization + developer API | OAuth/API keys live behind rate tiers |
| 14 | Hardening, a11y, load tests | Security checklist + perf targets met |
| 15 | Deployment, backup/DR, IaC, ops manual | Restore drill succeeds on clean instance |
| 16 | Beta, audits, reliability | Production readiness review signed |

## Risk register

| ID | Risk | P | Impact | Mitigation |
|---|---|---|---|---|
| R1 | Scope explosion | High | Delay | Strict phase gates; vertical slices; DoD per component |
| R2 | Auth/authz flaws cascade | Med | Critical | Central policy engine Phase 2; authz test matrix from Phase 3 |
| R3 | Monolith boundaries erode | Med | High | Interface-only cross-module access, lint rule, review checklist |
| R4 | Node.js perf ceiling on feeds | Low–Med | Medium | Benchmark Phase 7; optimize or extract hot paths |
| R5 | Vote/feed manipulation | Med | High | Server-authoritative scores, ledgers, heuristics, rate limits |
| R6 | Media pipeline cost/complexity | Med | Medium | Async workers, quotas, replaceable transcoder interface |
| R7 | Small-team bus factor | High | Medium | Documentation as deliverable, ADRs, boring tech |
| R8 | Spam floods at launch | Med | High | Rate limits + mod queues live before open beta |
| R9 | Dependency vulnerabilities | Med | Medium | Pinned deps, CI scanning, minimal dependency policy |
| R10 | Data loss | Low | Critical | Backups from Phase 2, restore drill Phase 15, WAL archiving |
| R11 | Privacy/compliance gaps | Med | High | Export + deletion + retention from Phase 3; privacy review gate |
| R12 | Overclaiming readiness | Med | Reputational | Honest DoD; known-limitations doc maintained |

## Known limitations at v1

Single-region deployment; ranking tuned for moderate scale; no federation; messaging without E2E encryption; moderation tooling human-powered.
