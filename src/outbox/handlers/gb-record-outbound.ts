import type { MessagesRepo } from '../../db/messages.repo.js';
import type { GuidedBoostClient } from '../../guidedboost/client.js';
import type { OutboxHandler } from '../registry.js';

export interface GbRecordOutboundDeps {
  messages: MessagesRepo;
  gb: GuidedBoostClient;
}

export function makeGbRecordOutbound(deps: GbRecordOutboundDeps): OutboxHandler {
  return async (job) => {
    const p = job.payload as {
      messageId: string;
      outboundKey: string;
      brand: string;
      phone: string;
      gbConversationId?: string;
      providerMessageId?: string;
      text: string;
      status: string;
      failureReason?: string;
    };
    const r = await deps.gb.recordOutboundMessage({
      brand: p.brand,
      phone: p.phone,
      gbConversationId: p.gbConversationId,
      providerMessageId: p.providerMessageId,
      text: p.text,
      status: p.status,
      failureReason: p.failureReason,
      idempotencyKey: `gbrec-out:${p.outboundKey}`,
    });
    await deps.messages.setGbMessageId(p.messageId, r.gbMessageId);
  };
}
