import type { ConversationsRepo } from '../../db/conversations.repo.js';
import type { MessagesRepo } from '../../db/messages.repo.js';
import type { GuidedBoostClient } from '../../guidedboost/client.js';
import type { MediaRef } from '../../providers/provider.types.js';
import type { OutboxHandler } from '../registry.js';

export interface GbRecordInboundDeps {
  conversations: ConversationsRepo;
  messages: MessagesRepo;
  gb: GuidedBoostClient;
}

export function makeGbRecordInbound(deps: GbRecordInboundDeps): OutboxHandler {
  return async (job) => {
    const p = job.payload as { conversationId: string; messageId: string };
    const convo = await deps.conversations.getById(p.conversationId);
    const msg = await deps.messages.getById(p.messageId);
    if (!convo || !msg) throw new Error('gb_record_inbound: missing conversation or message');
    // Identify hasn't resolved the GB conversation yet: throw so the outbox retries.
    if (!convo.gbConversationId) throw new Error('gb_record_inbound: gb conversation not resolved yet');
    const r = await deps.gb.recordInboundMessage({
      conversationId: convo.gbConversationId,
      leadId: convo.latestGbLeadId ?? undefined,
      sentAt: msg.createdAt instanceof Date ? msg.createdAt.toISOString() : undefined,
      providerMessageId: msg.providerMessageId ?? msg.id,
      text: msg.text ?? undefined,
      media: (msg.media as MediaRef | null) ?? undefined,
      status: 'received',
      idempotencyKey: `gbrec-in:${p.messageId}`,
    });
    await deps.messages.setGbMessageId(p.messageId, r.gbMessageId);
  };
}
