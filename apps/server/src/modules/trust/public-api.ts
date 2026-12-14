/**
 * Public API of the trust module. Other modules must import from here
 * only (monorepo module-boundary rule, CONTRIBUTING.md).
 */
export { createTrustService } from './service.js';
export type { TrustService } from './service.js';
