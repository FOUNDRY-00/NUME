# NUME — Domain Decomposition & Dependency Graph

Version 0.1 (Phase 0)

## 1. Domains and ownership

| # | Domain | Owns (data + logic) | Key exports (interface) |
|---|--------|---------------------|--------------------------|
| 1 | Identity | users, credentials, sessions, MFA secrets, recovery/verification tokens | Auth.verifySession(), Identity.createUser(), Identity.getUser() |
| 2 | Profiles | profile fields, follows, blocks, privacy settings | Profiles.getPublicProfile(), Profiles.isBlocked() |
| 3 | Communities | communities, members, roles, rules, bans, audit logs | Communities.canPost(), Communities.getMembership() |
| 4 | Content | posts, drafts, schedules, post media refs, edit history | Content.createPost(), Content.listByCommunity() |
| 5 | Discussion | comments, comment history, subscriptions | Discussion.createComment(), Discussion.listThread() |
| 6 | Voting | votes, score ledger, integrity events | Voting.castVote(), Voting.getScores() |
| 7 | Feeds | ranking configs, feed caches, personalization signals | Feeds.getHome(), Feeds.getCommunity() |
| 8 | Search | indexes, query interface, trending | Search.query() |
| 9 | Moderation | reports, actions, suspensions, appeals, spam signals | Moderation.openReport(), Moderation.enforce() |
| 10 | Notifications | notifications, preferences, delivery records | Notifications.notify() |
| 11 | Messaging | conversations, messages, read state | Messaging.send(), Messaging.canMessage() |
| 12 | Media | media objects, processing jobs, quotas | Media.registerUpload(), Media.getUrl() |
| 13 | Analytics | event rollups, dashboards | Analytics.record() |
| 14 | Monetization | entitlements, premium flags, provider adapters | Monetization.hasEntitlement() |
| 15 | Administration | platform config, feature flags, admin audit | Admin.getConfig(), Admin.isFlagOn() |
| 16 | Developer | API keys, OAuth clients, webhooks, rate tiers | Developer.authenticateClient() |
| 17 | Infrastructure/Ops | deploy configs, backups, migrations, monitoring | operational, not a runtime module |

## 2. Dependency graph (runtime, via interfaces only)

```mermaid
graph TD
  Identity --> Profiles
  Communities --> Identity
  Communities --> Profiles
  Content --> Communities
  Content --> Identity
  Content --> Media
  Discussion --> Content
  Discussion --> Identity
  Voting --> Identity
  Voting --> Communities
  Feeds --> Content
  Feeds --> Discussion
  Feeds --> Voting
  Feeds --> Communities
  Feeds --> Profiles
  Search --> Content
  Search --> Discussion
  Search --> Communities
  Search --> Profiles
  Moderation --> Communities
  Moderation --> Content
  Moderation --> Discussion
  Moderation --> Identity
  Moderation --> Messaging
  Notifications --> Identity
  Notifications --> Discussion
  Messaging --> Identity
  Messaging --> Moderation
  Analytics --> Identity
  Admin --> Identity
  Developer --> Identity
  Monetization --> Identity
```

Rules:
- No cycles; edges only through module interfaces.
- Identity, Profiles, Media, Notifications, Analytics, Admin are the leaf services most others depend on.
- Moderation never writes other modules' tables directly; it emits actions the owning module applies.

## 3. Domain event catalog (outbox)

user.registered, user.verified, user.suspended, post.created, post.updated, post.removed,
comment.created, vote.cast, vote.retracted, community.created, member.joined, member.banned,
report.opened, moderation.action.taken, media.processed, message.sent.

Consumers: notifications, search indexer, analytics rollups, feeds (score updates), spam signals.
