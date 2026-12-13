successfully downloaded text file (SHA: 4f7ad5a9e8f97c9a184ea1ed96281c4b148c4ab9)import { foundationMigrations } from './001_foundations.js';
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
];
