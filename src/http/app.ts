import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { healthRoutes } from './health.js';

export interface AppDeps {
  logger: FastifyBaseLogger;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ loggerInstance: deps.logger });
  app.register(healthRoutes);
  return app;
}
