import { foundationMigrations } from './001_foundations.js';
import { identityMigration } from './002_identity.js';

export const allMigrations = [...foundationMigrations, identityMigration];
