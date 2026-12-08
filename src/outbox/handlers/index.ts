import type { Logger } from 'pino';
import type { Db } from '../../db/client.js';
import { ConversationsRepo } from '../../db/conversations.repo.js';
import { MessagesRepo } from '../../db/messages.repo.js';
import { TelegramRelaysRepo } from '../../db/telegram-relays.repo.js';
import type { GuidedBoostClient } from '../../guidedboost/client.js';
import { makeProcessInboundWhatsapp } from '../../usecases/process-inbound-whatsapp.js';
import type { HandlerRegistry } from '../registry.js';
import type { OutboxRepo } from '../repo.js';
import { makeGbIdentify } from './gb-identify.js';
import { makeGbRecordOutbound } from './gb-record-outbound.js';
import { makeWaSendOutbound, type WaSender } from './wa-send-outbound.js';
import { makeGbRecordInbound } from './gb-record-inbound.js';
import { makeRelayToTelegram, type TelegramSender } from './relay-to-telegram.js';
import { makeHandleWhatsappStatus } from '../../usecases/handle-whatsapp-status.js';
import { makeGbUpdateStatus } from './gb-update-status.js';
import { makeTelegramEnrich } from './telegram-enrich.js';

export function registerInboundPipeline(
  registry: HandlerRegistry,
  d: { db: Db; outbox: OutboxRepo; gb: GuidedBoostClient; telegram: TelegramSender; agentChatId: string; logger?: Logger },
): void {
  const conversations = new ConversationsRepo(d.db);
  const messages = new MessagesRepo(d.db);
  const relays = new TelegramRelaysRepo(d.db);
  registry.register('process_inbound_whatsapp', makeProcessInboundWhatsapp({ conversations, messages, outbox: d.outbox }));
  registry.register(
    'relay_to_telegram',
    makeRelayToTelegram({ conversations, messages, relays, telegram: d.telegram, agentChatId: d.agentChatId }),
  );
  registry.register('gb_identify', makeGbIdentify({ conversations, gb: d.gb, outbox: d.outbox }));
  registry.register('gb_record_inbound', makeGbRecordInbound({ conversations, messages, gb: d.gb }));
  registry.register('telegram_enrich', makeTelegramEnrich({ conversations, messages, relays, telegram: d.telegram }));
}

export function registerOutboundPipeline(
  registry: HandlerRegistry,
  d: {
    db: Db;
    outbox: OutboxRepo;
    gb: GuidedBoostClient;
    telegram: TelegramSender;
    agentChatId: string;
    whatsapp: WaSender;
    logger?: Logger;
    agentEmail?: string;
    resolveAgentEmail?: () => Promise<string | undefined>;
  },
): void {
  const conversations = new ConversationsRepo(d.db);
  const messages = new MessagesRepo(d.db);
  registry.register(
    'wa_send_outbound',
    makeWaSendOutbound({
      db: d.db,
      conversations,
      messages,
      outbox: d.outbox,
      whatsapp: d.whatsapp,
      telegram: d.telegram,
      agentChatId: d.agentChatId,
      logger: d.logger,
    }),
  );
  registry.register('gb_record_outbound', makeGbRecordOutbound({ conversations, messages, gb: d.gb, agentEmail: d.agentEmail, resolveAgentEmail: d.resolveAgentEmail }));
  registry.register('handle_whatsapp_status', makeHandleWhatsappStatus({ messages, outbox: d.outbox, logger: d.logger }));
  registry.register('gb_update_status', makeGbUpdateStatus({ gb: d.gb }));
}
