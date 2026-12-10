import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { newCorrelationId } from '../logging/request-context.js';
import { healthRoutes } from './health.js';
import { whatsappWebhookRoutes } from './webhooks/whatsapp.js';
import { twilioWhatsappWebhookRoutes } from './webhooks/twilio-whatsapp.js';
import { twilioWhatsappStatusRoutes } from './webhooks/twilio-whatsapp-status.js';
import { telegramWebhookRoutes } from './webhooks/telegram.js';
import type { ConversationsRepo } from '../db/conversations.repo.js';
import type { TelegramRelaysRepo } from '../db/telegram-relays.repo.js';
import type { TelegramProvider } from '../providers/telegram/provider.js';
import type { Db } from '../db/client.js';
import type { InboundEventsRepo } from '../db/inbound-events.repo.js';
import type { OutboxRepo } from '../outbox/repo.js';
import type { WhatsAppCloudProvider } from '../providers/whatsapp/provider.js';
import type { TwilioWhatsAppProvider } from '../providers/whatsapp-twilio/provider.js';

export interface AppDeps {
  logger: FastifyBaseLogger;
  checkReady?: () => Promise<boolean>;
  readyTimeoutMs?: number;
  whatsappProvider?: WhatsAppCloudProvider;
  /** Twilio-hosted WhatsApp inbound transport (separate endpoint; requires publicBaseUrl). */
  twilioWhatsappProvider?: TwilioWhatsAppProvider;
  /** External origin (scheme+host) used to validate Twilio signatures behind the Render proxy. */
  publicBaseUrl?: string;
  db?: Db;
  inboundEventsRepo?: InboundEventsRepo;
  outboxRepo?: OutboxRepo;
  telegramProvider?: TelegramProvider;
  conversationsRepo?: ConversationsRepo;
  telegramRelaysRepo?: TelegramRelaysRepo;
  agentChatId?: string;
  /** Reply-authorized chats (incl. the agent). When set, supersedes agentChatId for the allowlist. */
  replyChatIds?: string[];
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    loggerInstance: deps.logger,
    genReqId: (req) => newCorrelationId(req.headers['x-correlation-id']),
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-correlation-id', req.id);
  });
  app.register(healthRoutes({ checkReady: deps.checkReady, readyTimeoutMs: deps.readyTimeoutMs }));
  if (deps.whatsappProvider && deps.db && deps.inboundEventsRepo && deps.outboxRepo) {
    app.register(
      whatsappWebhookRoutes({
        db: deps.db,
        provider: deps.whatsappProvider,
        inboundEventsRepo: deps.inboundEventsRepo,
        outboxRepo: deps.outboxRepo,
      }),
    );
  }
  if (
    deps.twilioWhatsappProvider &&
    deps.publicBaseUrl &&
    deps.db &&
    deps.inboundEventsRepo &&
    deps.outboxRepo
  ) {
    app.register(
      twilioWhatsappWebhookRoutes({
        db: deps.db,
        provider: deps.twilioWhatsappProvider,
        inboundEventsRepo: deps.inboundEventsRepo,
        outboxRepo: deps.outboxRepo,
        publicBaseUrl: deps.publicBaseUrl,
      }),
    );
    // Twilio outbound delivery status callbacks (separate endpoint; reuses the same signature auth
    // and the existing status pipeline). Registered whenever Twilio signature validation is available.
    app.register(
      twilioWhatsappStatusRoutes({
        db: deps.db,
        provider: deps.twilioWhatsappProvider,
        inboundEventsRepo: deps.inboundEventsRepo,
        outboxRepo: deps.outboxRepo,
        publicBaseUrl: deps.publicBaseUrl,
      }),
    );
  }
  if (deps.telegramProvider && deps.conversationsRepo && deps.telegramRelaysRepo && deps.outboxRepo) {
    app.register(
      telegramWebhookRoutes({
        provider: deps.telegramProvider,
        conversationsRepo: deps.conversationsRepo,
        relaysRepo: deps.telegramRelaysRepo,
        outboxRepo: deps.outboxRepo,
        agentChatId: deps.agentChatId,
        replyChatIds: deps.replyChatIds,
      }),
    );
  }
  return app;
}
