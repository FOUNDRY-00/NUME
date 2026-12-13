/**
 * Public API of the admin module. Other modules must import from here
 * only (monorepo module-boundary rule, CONTRIBUTING.md).
 */
export { createAdminService, parseSettingsPatch, SETTING_KEYS } from './service.js';
export type { AdminService, SettingsPatch, SettingKey } from './service.js';
