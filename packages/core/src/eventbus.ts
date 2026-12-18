/**
 * Event backbone (Phase 24): Postgres LISTEN/NOTIFY as a zero-dependency
 * event bus. Migration 021 installs a trigger that pg_notify's the
 * 'nume_events' channel on every outbox insert; the worker listens and is
 * nudged to dispatch in near real time. Polling remains as the fallback.
 */
import { Pool } from 'pg';

export interface OutboxEventListener {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface OutboxEventListenerOptions {
  databaseUrl: string;
  channel?: string;
  onEvent: (eventId: string) => void;
  onError?: (err: Error) => void;
}

export function createOutboxEventListener(options: OutboxEventListenerOptions): OutboxEventListener {
  const channel = options.channel ?? 'nume_events';
  let pool: Pool | null = null;
  let stopping = false;

  async function loop(): Promise<void> {
    while (!stopping) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let client: any = null;
      try {
        pool = pool ?? new Pool({ connectionString: options.databaseUrl, max: 1 });
        client = await pool.connect();
        await client.query('LISTEN ' + channel);
        client.on('notification', (msg: { payload?: string }) => {
          if (msg.payload) options.onEvent(msg.payload);
        });
        await new Promise<void>((resolve) => {
          client?.on('error', () => resolve());
        });
      } catch (err) {
        options.onError?.(err as Error);
      } finally {
        try {
          client?.release();
        } catch {
          // connection already gone
        }
      }
      if (!stopping) await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    }
  }

  return {
    start: () => {
      void loop();
      return Promise.resolve();
    },
    async stop() {
      stopping = true;
      try {
        await pool?.end();
      } catch {
        // pool already closed
      }
    },
  };
}
