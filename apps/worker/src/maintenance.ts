/**
 * Phase 15: retention sweeps. Bounded, idempotent deletes that keep
 * operational tables from growing without limit. The append-only audit
 * log is intentionally never touched.
 */
import type { DbPool } from '@nume/core';

export function createMaintenanceService(pool: DbPool) {
  return {
    async sweep(): Promise<Record<string, number>> {
      const outbox = await pool.query("DELETE FROM outbox WHERE dispatched_at IS NOT NULL AND created_at < now() - interval '7 days'");
      const attempts = await pool.query("DELETE FROM login_attempts WHERE created_at < now() - interval '90 days'");
      const sessions = await pool.query("DELETE FROM sessions WHERE expires_at < now() - interval '30 days' OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days')");
      const tokens = await pool.query("DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days'");
      // Phase 20: expired OAuth codes and old webhook delivery journal rows.
      const oauthCodes = await pool.query("DELETE FROM oauth_auth_codes WHERE expires_at < now() - interval '1 day'");
      const webhookRows = await pool.query("DELETE FROM webhook_deliveries WHERE status <> 'pending' AND created_at < now() - interval '30 days'");
      return {
        outbox: outbox.rowCount ?? 0,
        loginAttempts: attempts.rowCount ?? 0,
        sessions: sessions.rowCount ?? 0,
        authTokens: tokens.rowCount ?? 0,
        oauthCodes: oauthCodes.rowCount ?? 0,
        webhookDeliveries: webhookRows.rowCount ?? 0,
      };
    },
  };
}

export type MaintenanceService = ReturnType<typeof createMaintenanceService>;
