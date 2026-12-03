import type { FastifyInstance } from 'fastify';

export interface HealthDeps {
  checkReady?: () => Promise<boolean>;
  /** Max time to wait for the readiness check before reporting not_ready. */
  readyTimeoutMs?: number;
}

export function healthRoutes(deps: HealthDeps = {}) {
  const timeoutMs = deps.readyTimeoutMs ?? 1500;
  return async function (app: FastifyInstance): Promise<void> {
    // Pure liveness: no DB.
    app.get('/health', async () => ({ status: 'ok' }));

    app.get('/ready', async (_req, reply) => {
      let ok = false;
      let timer: NodeJS.Timeout | undefined;
      try {
        ok = deps.checkReady
          ? await Promise.race([
              deps.checkReady(),
              new Promise<boolean>((_, rej) => {
                timer = setTimeout(() => rej(new Error('readiness check timed out')), timeoutMs);
              }),
            ])
          : true;
      } catch {
        ok = false;
      } finally {
        if (timer) clearTimeout(timer);
      }
      return reply.code(ok ? 200 : 503).send({ status: ok ? 'ready' : 'not_ready' });
    });
  };
}
