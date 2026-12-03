import type { ConversationsRepo } from '../../db/conversations.repo.js';
import type { MessagesRepo } from '../../db/messages.repo.js';
import type { GuidedBoostClient } from '../../guidedboost/client.js';
import type { OutboxHandler } from '../registry.js';

export interface GbRecordOutboundDeps {
  conversations: ConversationsRepo;
  messages: MessagesRepo;
  gb: GuidedBoostClient;
  /** Configured Phase-1 agent email (sent as agent_email; omitted when unset). */
  agentEmail?: string;
}

export function makeGbRecordOutbound(deps: GbRecordOutboundDeps): OutboxHandler {
  return async (job) => {
    const p = job.payload as {
      messageId: string;
      outboundKey: string;
      providerMessageId?: string;
      text: string;
      status: string;
      failureReason?: string;
    };
    const msg = await deps.messages.getById(p.messageId);
    if (!msg) throw new Error('gb_record_outbound: message not found');
    const convo = await deps.conversations.getById(msg.conversationId);
    // Identify hasn't resolved the GB conversation yet: throw so the outbox retries.
    if (!convo?.gbConversationId) throw new Error('gb_record_outbound: gb conversation not resolved yet');
    const r = await deps.gb.recordOutboundMessage({
      conversationId: convo.gbConversationId,
      leadId: convo.latestGbLeadId ?? undefined,
      // GB requires a provider_message_id; a failed/blocked send has none, so use the stable outbound key.
      providerMessageId: p.providerMessageId ?? p.outboundKey,
      text: p.text,
      sentAt: new Date().toISOString(),
      status: p.status,
      agentEmail: deps.agentEmail,
      idempotencyKey: `gbrec-out:${p.outboundKey}`,
    });
    await deps.messages.setGbMessageId(p.messageId, r.gbMessageId);
  };
}
