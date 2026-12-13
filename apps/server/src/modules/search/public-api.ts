/** Public API of the search module (module-boundary rule). */
export { createSearchService } from './service.js';
export {
  parseSearchQuery,
  parseSearchType,
  parseSearchSort,
  clampLimit,
  clampOffset,
  SEARCH_TYPES,
  SEARCH_SORTS,
} from './service.js';
export type { SearchService, SearchType, SearchSort } from "./service.js";
