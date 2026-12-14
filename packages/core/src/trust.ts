/**
 * Phase 18: spam/trust scoring. Pure function over observable signals;
 * bands gate capabilities (e.g. restricted accounts cannot post links).
 */
export interface TrustSignals {
  accountAgeDays: number;
  emailVerified: boolean;
  contributionScore: number;
  removedPosts90d: number;
  failedLogins90d: number;
  moderationActions90d: number;
}

export type TrustBand = "trusted" | "standard" | "restricted";

export interface TrustResult {
  score: number;
  band: TrustBand;
}

export function computeTrustScore(signals: TrustSignals): TrustResult {
  let score = 50;
  if (signals.emailVerified) score += 15;
  score += Math.min(15, Math.floor(Math.max(0, signals.accountAgeDays) / 30) * 3);
  if (signals.contributionScore > 0) {
    score += Math.min(20, Math.floor(signals.contributionScore / 10));
  }
  score -= signals.removedPosts90d * 10;
  score -= Math.min(20, Math.max(0, signals.failedLogins90d));
  score -= Math.max(0, signals.moderationActions90d) * 15;
  score = Math.max(0, Math.min(100, score));
  const band: TrustBand = score >= 70 ? "trusted" : score >= 40 ? "standard" : "restricted";
  return { score, band };
}
