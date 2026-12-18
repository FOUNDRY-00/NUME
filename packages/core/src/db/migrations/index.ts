import { foundationMigrations } from './001_foundations.js';
import { identityMigration } from './002_identity.js';
import { communitiesMigration } from './003_communities.js';
import { contentDiscussionMigration } from './004_content_discussion.js';
import { votingMigration } from './005_voting.js';
import { feedsMigration } from './006_feeds.js';
import { searchMigration } from './007_search.js';
import { moderationMigration } from './008_moderation.js';
import { notificationsMigration } from './009_notifications.js';
import { mediaMigration } from './010_media.js';
import { emailMigration } from './011_email_messages.js';
import { adminPlatformMigration } from './012_admin_platform.js';
import { developerApiMigration } from './013_developer_api.js';
import { emailRetryMigration } from './014_email_retries.js';
import { trustAndPowMigration } from './015_trust_and_pow.js';
import { semanticSearchMigration } from './016_semantic.js';
import { realtimeOauthMigration } from './017_realtime_oauth.js';
import { aiModerationMediaMigration } from './018_ai_moderation_media.js';
import { federationMigration } from './019_federation.js';
import { sharedKvMigration } from './020_shared_kv.js';
import { eventBackboneMigration } from './021_event_backbone.js';
import { trustCollabMigration } from './022_trust_collab.js';
import { productionHardeningMigration } from './023_production_hardening.js';

// Forward-only migration list. Every migration must be registered here
// exactly once, in numeric order.
export const allMigrations = [
  ...foundationMigrations,
  identityMigration,
  communitiesMigration,
  contentDiscussionMigration,
  votingMigration,
  feedsMigration,
  searchMigration,
  moderationMigration,
  notificationsMigration,
  mediaMigration,
  emailMigration,
  adminPlatformMigration,
  developerApiMigration,
  emailRetryMigration,
  trustAndPowMigration,
  semanticSearchMigration,
  realtimeOauthMigration,
  aiModerationMediaMigration,
  federationMigration,
  sharedKvMigration,
  eventBackboneMigration,
  trustCollabMigration,
  productionHardeningMigration,
];
