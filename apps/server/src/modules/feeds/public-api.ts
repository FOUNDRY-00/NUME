/** Public API of the feeds module (module-boundary rule). */
export { createFeedsService, parseRankParams, rankExpression } from './service.js';
export type { FeedsService, FeedName, FeedSort, RankParams } from "./service.js";
