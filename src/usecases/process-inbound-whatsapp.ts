import type { ConversationsRepo } from '../db/conversations.repo.js';
import type { MessagesRepo } from '../db/messages.repo.js';
import type { OutboxRepo } from '../outbox/repo.js';
import type { OutboxHandler } from '../outbox/registry.js';
import type { InboundMessage } from '../providers/provider.types.js';

export interface ProcessInboundDeps {
  conversations: ConversationsRepo;
  messages: MessagesRepo;
  outbox: OutboxRepo;
}

export function makeProcessInboundWhatsapp(deps: ProcessInboundDeps): OutboxHandler {
  return async (job) => {
    const { message } = job.payload as { inboundEventId: string; message: InboundMessage };
    // 24h window runs from the guest's actual message time, not when the worker processed it.
    const sentAt = new Date(message.timestamp);
    const lastInboundAt = Number.isNaN(sentAt.getTime()) ? new Date() : sentAt;
    const convo = await deps.conversations.upsertByPerson(message.brand, message.from, lastInboundAt);
    const msg = await deps.messages.insertInboundIfNew(convo.id, {
      providerMessageId: message.providerMessageId,
      text: message.text,
      media: message.media,
      status: 'received',
    });
    const pid = message.providerMessageId;
    // Relay and identify are independent jobs: GB being down must never block the relay.
    await deps.outbox.enqueue({
      type: 'relay_to_telegram',
      idempotencyKey: `relay:${pid}`,
      payload: { conversationId: convo.id, messageId: msg.id },
    });
    await deps.outbox.enqueue({
      type: 'gb_identify',
      idempotencyKey: `gbid:${pid}`,
      payload: {
        conversationId: convo.id,
        messageId: msg.id,
        brand: message.brand,
        phone: convo.waPhone,
        text: message.text ?? '',
        ...(message.profileName ? { profileName: message.profileName } : {}),
        media: message.media ?? null,
      },
    });
  };
}
