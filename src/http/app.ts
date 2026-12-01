import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { healthRoutes } from './health.js';

export interface AppDeps {
  logger: FastifyBaseLogger;
  checkReady?: () => Promise<boolean>;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ loggerInstance: deps.logger });
  app.register(healthRoutes({ checkReady: deps.checkReady }));
  return app;
}
