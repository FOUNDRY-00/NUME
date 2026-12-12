# NUME — Product Requirements Document (PRD)

Version: 0.1 (Phase 0) · Status: Approved at Phase 1 start

## 1. Vision

NUME is a sovereign, community-driven discussion platform: "Where Knowledge Meets Community."
It is independently owned and operable — its code, data model, ranking, moderation, and infrastructure
are NUME-owned. It is not dependent on any third-party social platform to function.

## 2. Goals

| # | Goal | Success signal |
|---|------|----------------|
| G1 | Deliver core discussion value (posts, threads, votes, feeds) | A user can join, post, discuss, and follow communities end-to-end |
| G2 | Sovereign operation | Full feature set runs on self-hosted infrastructure with zero mandatory external services |
| G3 | Trust & safety | Moderation queues, reports, bans, audit logs operational before public launch |
| G4 | Production quality | CI green, test coverage on all domains, security checklist passed |
| G5 | Operational readiness | One-command self-hosted deployment with backup/restore verified |

## 3. Non-goals (Phase 0–1)

- Federation / ActivityPub.
- Native mobile apps (responsive web first).
- E2E-encrypted messaging (not advertised unless implemented and audited).
- Live streaming, marketplaces, crypto/payments integrations.

## 4. Personas

- **Reader** — consumes feeds, searches, votes occasionally.
- **Contributor** — creates posts/comments, joins communities, manages profile and privacy.
- **Community Moderator** — manages one or more communities: rules, queues, members, bans.
- **Community Owner** — full control of a community including settings and admin roles.
- **Platform Admin** — operates the instance: users, config, feature flags, abuse, analytics.
- **Developer** — consumes the public API with a token/OAuth client.

## 5. Feature scope (Phases 3–16)

### 5.1 Identity & Profiles (Phase 3)
Registration (email verification), login/logout, password recovery, sessions, MFA (TOTP),
optional passkeys, account recovery, data export, account deletion, privacy controls,
profiles (display name, bio, avatar, banner, links, contribution score).

### 5.2 Communities (Phase 4)
Creation, ownership transfer, admin/moderator roles, membership (public/restricted/private),
rules, description, icon/banner, settings, discovery, invitations, audit logs.

### 5.3 Content Engine (Phase 5)
Text, link, image, video, gallery, poll posts; drafts; scheduled publication; edit history;
deletion (soft); visibility; NSFW/spoiler classification; lifecycle (locked/removed/archived).

### 5.4 Discussion Engine (Phase 5)
Nested comments (bounded depth, load-more), editing with history, deletion tombstones,
sorting (best/new/top/controversial), thread collapsing, @mentions, subscriptions,
thread locking, moderator removal, comment audit policies.

### 5.5 Voting (Phase 6)
Upvote/downvote (community-configurable), server-authoritative scores, duplicate prevention,
vote change tracking, rate limiting, abuse heuristics, contribution-score integration.

### 5.6 Feeds (Phase 7)
Home (personalized), community, popular, latest, following, trending; per-user feed preferences;
server-side ranking with NUME-owned, configurable scoring (time decay + engagement + quality priors);
manipulation resistance.

### 5.7 Search & Discovery (Phase 8)
Global/community/post/user/comment search; filters; trending topics; related communities.
Postgres full-text first; optional self-hosted engine behind an internal interface.

### 5.8 Moderation & Governance (Phase 9)
Reports (content/user), community queues, permissions matrix, bans (community + platform),
temporary suspensions, spam/abuse detection, appeals, moderation history, audit logs, policy management, rate limits.

### 5.9 Notifications (Phase 10)
Replies, mentions, votes, community events, mod actions, followed discussions; per-type preferences;
in-app center; optional self-hosted email; optional push (web push, VAPID).

### 5.10 Messaging (Phase 10)
1:1 and group conversations, delivery/read status, blocking, reporting, rate limits, retention policies.

### 5.11 Media (Phase 11)
Uploads, MIME sniffing, image pipeline (resize/thumbnails), video pipeline (async transcode),
storage abstraction (local/S3-compatible), quotas, malware-scan hook, access policies.

### 5.12 Administration (Phase 12)
Config, users, communities, moderation ops, abuse investigation, audit records, feature flags,
service health, analytics dashboards, retention management.

### 5.13 Monetization & Developer Platform (Phase 13)
Premium tiers, optional payments behind an isolated interface (provider-agnostic),
public REST API + API keys/OAuth clients, webhooks, rate tiers.

### 5.14 Hardening, Deployment, Release (Phases 14–16)
Security hardening, a11y (WCAG 2.1 AA target), performance/load tests, containers,
IaC, backup/DR, beta program.

## 6. Functional acceptance (launch gate, abbreviated)

1. A new user can register, verify email, enable MFA, and be suspended/banned/undeleted correctly by authorized roles.
2. A community owner can create a private community, invite members, and non-members cannot read or post (verified by tests).
3. Voting is server-authoritative; client-submitted scores are never trusted; duplicate votes impossible under concurrency (integration test).
4. Feed ranking is configurable without redeploy; changes are auditable.
5. Every moderator/admin action is attributable in an audit log.
6. Media uploads reject mismatched MIME types and oversized files (test suite).
7. Full backup + restore on a clean instance reproduces all data (documented, rehearsed).
8. All Phase 14 security checks (OWASP ASVS L1 subset) pass.

## 7. Constraints & principles

- Modular monolith first; services extracted only on measured need.
- No feature ships without tests, authorization checks, and documentation.
- No dependency without documented justification (license, maintenance, risk).
- No claims of scale without benchmarks.
