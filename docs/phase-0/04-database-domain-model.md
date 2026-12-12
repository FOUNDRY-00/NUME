# NUME — Database Domain Model (Phase 0)

Version 0.1. Schema is implemented incrementally in Phases 2–13; this is the target domain model.
All tables: id uuid pk default gen_random_uuid(), created_at timestamptz, updated_at timestamptz
unless noted. Postgres 16.

## Core entities

- users(id, email citext UNIQUE, email_verified_at, password_hash, status ENUM(active,suspended,deleted), username citext UNIQUE, deleted_at)
- profiles(user_id pk fk users, display_name, bio, avatar_media_id, banner_media_id, privacy_json, contribution_score bigint)
- credentials(id, user_id, kind ENUM(password,totp,passkey,oauth), secret bytea, label, last_used_at)
- sessions(id, user_id, token_hash, expires_at, revoked_at, ip inet, user_agent, mfa_passed bool)
- communities(id, slug citext UNIQUE, name, description, visibility ENUM(public,restricted,private), owner_id fk users, member_count bigint, status, settings_json)
- community_members(community_id, user_id, role ENUM(owner,admin,mod,member), joined_at, PK(community_id,user_id))
- community_rules(id, community_id, ordinal, title, description)
- community_bans(id, community_id, user_id, reason, expires_at, issued_by)
- posts(id, community_id, author_id, type ENUM(text,link,image,video,gallery,poll), title, body, url, url_meta_json, nsfw bool, spoiler bool, status ENUM(draft,scheduled,published,locked,removed,archived), published_at, scheduled_for, score_cached bigint, comment_count_cached int)
- post_edits(post_id, editor_id, diff jsonb, edited_at)
- poll_options(id, post_id, ordinal, text); poll_votes(post_id, option_id, user_id, PK(post_id,user_id))
- comments(id, post_id, author_id, parent_id fk comments, body, depth smallint, status ENUM(active,edited,removed,deleted), score_cached bigint, reply_count_cached int)
- comment_edits(comment_id, editor_id, diff jsonb, edited_at)
- votes(id, target ENUM(post,comment), target_id, user_id, value smallint CHECK(value IN (-1,1)), UNIQUE(target, target_id, user_id))
- vote_events(id, vote_id, kind, meta_json, created_at) — integrity ledger
- post_media(post_id, media_id, ordinal)
- media(id, owner_id, kind ENUM(image,video,file), mime, size_bytes, storage_key, checksum, scan_status ENUM(pending,clean,flagged), width, height, duration_ms, status, metadata_json)
- reports(id, reporter_id, target ENUM(post,comment,user,message), target_id, reason ENUM(spam,abuse,harassment,misinfo,other), detail, status ENUM(open,actioned,rejected,appealed), assigned_to, resolved_at)
- moderation_actions(id, actor_id, actor_role ENUM(mod,community_admin,platform_admin), scope_community_id, action, target, target_id, reason, expires_at, report_id)
- appeals(id, report_id or action_id, appellant_id, statement, status, decided_by, decided_at)
- notifications(id, user_id, type, actor_id, entity, entity_id, read_at, payload_json)
- notification_prefs(user_id, type, channel ENUM(inapp,email,push), enabled)
- conversations(id, kind ENUM(dm,group), created_by)
- conversation_members(conversation_id, user_id, joined_at, last_read_message_id)
- messages(id, conversation_id, sender_id, body, status, removed_at)
- blocks(blocker_id, blocked_id, PK(blocker_id, blocked_id))
- follows(follower_id, followee_id, PK(follower_id, followee_id)); community_follows(user_id, community_id, PK)
- feed_configs(id, name, params_json, is_default); feed_signals(user_id, community_id, engagement_score, updated_at)
- search_index_entries(entity, entity_id, tsvector_content, community_id, visibility)
- api_clients(id, owner_id, name, key_hash, scopes text[], rate_tier, created_at, revoked_at)
- webhooks(id, client_id, url, secret_hash, events text[])
- audit_log(id, actor_id, action, entity, entity_id, ip, meta_json, created_at) — append-only
- outbox(id, topic, payload jsonb, created_at, dispatched_at)
- platform_config(key pk, value jsonb, updated_by, updated_at)
- feature_flags(key pk, enabled bool, rollout_json)
- entitlements(user_id, product ENUM(premium,...), source, valid_until)

## Indexing strategy (initial)

- posts (community_id, published_at DESC), posts (status, score_cached DESC), partial index for published; GIN on tsvector for search.
- comments (post_id, parent_id, score_cached); votes (target_id); sessions (token_hash); notifications (user_id, read_at); media (owner_id); reports (status, created_at).

## Integrity rules

- Votes/scores computed server-side; *_cached columns updated by triggers/workers and reconciled nightly.
- audit_log and outbox are append-only (no UPDATE/DELETE grants to the app role).
- Soft deletes: status transitions; retention jobs perform final purge per platform_config.
