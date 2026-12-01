import type { ConversationsRepo } from '../../db/conversations.repo.js';
import type { MessagesRepo } from '../../db/messages.repo.js';
import { isWindowValid } from '../../domain/window.js';
import type { OutboundMessage, SendResult } from '../../providers/provider.types.js';
import type { OutboxHandler } from '../registry.js';
import type { OutboxRepo } from '../repo.js';
import type { TelegramSender } from './relay-to-telegram.js';

export interface WaSender {
  send(msg: OutboundMessage): Promise<SendResult>;
}

export interface WaSendOutboundDeps {
  conversations: ConversationsRepo;
  messages: MessagesRepo;
  outbox: OutboxRepo;
  whatsapp: WaSender;
  telegram: TelegramSender;
  agentChatId: string;
  now?: () => Date;
}

const TERMINAL = new Set(['sent', 'delivered', 'read', 'failed']);
export const WINDOW_EXPIRED = 'window_expired_no_template';

export function makeWaSendOutbound(deps: WaSendOutboundDeps): OutboxHandler {
  const now = deps.now ?? (() => new Date());
  return async (job) => {
    const p = job.payload as { conversationId: string; text: string; outboundKey?: string; guestFirstName?: string };
    const outboundKey = p.outboundKey ?? job.idempotencyKey;
    if (!outboundKey) throw new Error('wa_send_outbound: no outbound key (payload.outboundKey or job idempotencyKey)');

    const row = await deps.messages.insertOutboundIfNew({
      conversationId: p.conversationId,
      outboundKey,
      text: p.text,
      status: 'pending',
    });
    if (TERMINAL.has(row.status)) return; // already handled; never re-send

    const convo = await deps.conversations.getById(p.conversationId);
    if (!convo) throw new Error(`wa_send_outbound: conversation ${p.conversationId} not found`);

    const gbBase = {
      messageId: row.id,
      outboundKey,
      brand: convo.brand,
      phone: convo.waPhone,
      gbConversationId: convo.gbConversationId ?? undefined,
      text: p.text,
    };
    const gbKey = `gbrec-out:${outboundKey}`;

    // Window is evaluated at execution time, not enqueue time.
    if (isWindowValid(convo.lastInboundAt, now())) {
      const { providerMessageId } = await deps.whatsapp.send({ to: convo.waPhone, text: p.text });
      // Enqueue before the terminal update so a crash in between cannot lose the GB record.
      await deps.outbox.enqueue({
        type: 'gb_record_outbound',
        payload: { ...gbBase, providerMessageId, status: 'sent' },
        idempotencyKey: gbKey,
      });
      await deps.messages.updateOutbound(row.id, { status: 'sent', providerMessageId });
      return;
    }

    // Expired, no template in Phase 1: block (no Meta call), record, notify. Terminal state is written
    // last so a failed notice retries instead of being swallowed.
    await deps.outbox.enqueue({
      type: 'gb_record_outbound',
      payload: { ...gbBase, status: 'failed', failureReason: WINDOW_EXPIRED },
      idempotencyKey: gbKey,
    });
    const guest = p.guestFirstName || convo.waPhone;
    await deps.telegram.send(
      deps.agentChatId,
      `⛔ Reply not sent — the 24-hour WhatsApp window for ${guest} has expired and no approved template is available.`,
    );
    await deps.messages.updateOutbound(row.id, { status: 'failed', failureReason: WINDOW_EXPIRED });
  };
}
