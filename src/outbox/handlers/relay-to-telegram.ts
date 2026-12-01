import type { ConversationsRepo } from '../../db/conversations.repo.js';
import type { MessagesRepo } from '../../db/messages.repo.js';
import type { TelegramRelaysRepo } from '../../db/telegram-relays.repo.js';
import type { MediaRef } from '../../providers/provider.types.js';
import { formatRelayCard } from '../../usecases/relay-card.js';
import type { OutboxHandler } from '../registry.js';

export interface TelegramSender {
  send(chatId: number | string, text: string): Promise<{ messageId: number }>;
  editMessage(chatId: number | string, messageId: number, text: string): Promise<void>;
}

export interface RelayDeps {
  conversations: ConversationsRepo;
  messages: MessagesRepo;
  relays: TelegramRelaysRepo;
  telegram: TelegramSender;
  agentChatId: string;
}

export function makeRelayToTelegram(deps: RelayDeps): OutboxHandler {
  return async (job) => {
    const { conversationId, messageId } = job.payload as { conversationId: string; messageId: string };
    if (await deps.relays.findBySource(messageId, 'relay')) return; // already relayed
    const convo = await deps.conversations.getById(conversationId);
    const msg = await deps.messages.getById(messageId);
    if (!convo || !msg) throw new Error(`relay: missing conversation or message (${conversationId}/${messageId})`);
    const card = formatRelayCard({
      conversationId,
      phone: convo.waPhone,
      text: msg.text,
      media: msg.media as MediaRef | null,
    });
    const { messageId: tgId } = await deps.telegram.send(deps.agentChatId, card);
    await deps.relays.insert({
      telegramChatId: String(deps.agentChatId),
      telegramMessageId: String(tgId),
      conversationId,
      sourceMessageId: messageId,
      kind: 'relay',
    });
  };
}
