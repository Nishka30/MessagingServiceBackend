import type { FastifyInstance } from 'fastify';

export interface HealthDeps {
  checkReady?: () => Promise<boolean>;
}

export function healthRoutes(deps: HealthDeps = {}) {
  return async function (app: FastifyInstance): Promise<void> {
    // Pure liveness: no DB.
    app.get('/health', async () => ({ status: 'ok' }));

    app.get('/ready', async (_req, reply) => {
      let ok = false;
      try {
        ok = deps.checkReady ? await deps.checkReady() : true;
      } catch {
        ok = false;
      }
      return reply.code(ok ? 200 : 503).send({ status: ok ? 'ready' : 'not_ready' });
    });
  };
}
