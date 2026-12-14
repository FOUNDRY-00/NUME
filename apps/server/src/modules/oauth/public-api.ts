/** Public API of the OAuth/webhooks module (module-boundary rule). */
export { createOauthService } from './service.js';
export {
  OAUTH_SCOPES,
  WEBHOOK_TOPICS,
  parseScopes,
  isSubset,
  normalizeRedirectUris,
  normalizeWebhookUrl,
  normalizeTopics,
} from './service.js';
export type { OauthService, OAuthScope } from './service.js';
