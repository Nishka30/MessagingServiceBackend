import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { logger } from '../logging/logger.js';
import { healthRoutes } from './health.js';

export function buildApp(): FastifyInstance {
  const app = Fastify({ loggerInstance: logger as FastifyBaseLogger });
  app.register(healthRoutes);
  return app;
}
