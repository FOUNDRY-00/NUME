import { foundationMigrations } from './001_foundations.js';
import { identityMigration } from './002_identity.js';
import { contentDiscussionMigration } from './004_content_discussion.js';
import { votingMigration } from './005_voting.js';
import { feedsMigration } from './006_feeds.js';
import { communitiesMigration } from './003_communities.js';

export const allMigrations = [...foundationMigrations, identityMigration, communitiesMigration];
