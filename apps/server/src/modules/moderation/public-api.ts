/** Public API of the moderation module (module-boundary rule). */
export { createModerationService } from './service.js';
export {
  parseReason,
  parseTargetType,
  parseResolution,
  parseAppealDecision,
  validateDetails,
  validateStatement,
  REPORT_REASONS,
  RESOLUTIONS,
  APPEAL_DECISIONS,
} from './service.js';
export type {
  ModerationService,
  ReportReason,
  ReportTargetType,
  Resolution,
  AppealDecision,
  ReportStatus,
 } from "./service.js";
