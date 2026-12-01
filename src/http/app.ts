import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { healthRoutes } from './health.js';
import { whatsappWebhookRoutes } from './webhooks/whatsapp.js';
import type { InboundEventsRepo } from '../db/inbound-events.repo.js';
import type { OutboxRepo } from '../outbox/repo.js';
import type { WhatsAppCloudProvider } from '../providers/whatsapp/provider.js';

export interface AppDeps {
  logger: FastifyBaseLogger;
  checkReady?: () => Promise<boolean>;
  whatsappProvider?: WhatsAppCloudProvider;
  inboundEventsRepo?: InboundEventsRepo;
  outboxRepo?: OutboxRepo;
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ loggerInstance: deps.logger });
  app.register(healthRoutes({ checkReady: deps.checkReady }));
  if (deps.whatsappProvider && deps.inboundEventsRepo && deps.outboxRepo) {
    app.register(
      whatsappWebhookRoutes({
        provider: deps.whatsappProvider,
        inboundEventsRepo: deps.inboundEventsRepo,
        outboxRepo: deps.outboxRepo,
      }),
    );
  }
  return app;
}
