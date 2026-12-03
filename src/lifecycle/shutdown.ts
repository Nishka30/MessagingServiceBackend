import type { Logger } from 'pino';

export interface ShutdownDeps {
  app: { close(): Promise<unknown> };
  worker: { stop(): Promise<void> };
  db: { close(): Promise<unknown> };
  logger: Logger;
}

/**
 * One deterministic sequence: stop accepting requests, drain the outbox worker, close the DB.
 * Idempotent: repeated calls (e.g. SIGINT then SIGTERM) share the same run.
 */
export function createShutdown(d: ShutdownDeps): () => Promise<void> {
  let running: Promise<void> | undefined;
  const step = async (name: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      d.logger.error({ err, step: name }, 'shutdown step failed');
    }
  };
  return () =>
    (running ??= (async () => {
      d.logger.info('shutting down');
      await step('http', () => d.app.close());
      await step('worker', () => d.worker.stop());
      await step('db', () => d.db.close());
      d.logger.info('shutdown complete');
    })());
}
