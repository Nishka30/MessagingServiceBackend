import type { ConversationsRepo } from '../../db/conversations.repo.js';
import type { GuidedBoostClient } from '../../guidedboost/client.js';
import type { OutboxRepo } from '../repo.js';
import type { OutboxHandler } from '../registry.js';

export interface GbIdentifyDeps {
  conversations: ConversationsRepo;
  gb: GuidedBoostClient;
  outbox: OutboxRepo;
}

export function makeGbIdentify(deps: GbIdentifyDeps): OutboxHandler {
  return async (job) => {
    const p = job.payload as {
      conversationId: string;
      messageId: string;
      brand: string;
      phone: string;
      text: string;
      profileName?: string;
      media?: unknown;
    };
    const r = await deps.gb.identifyGuest({
      brand: p.brand,
      phone: p.phone,
      text: p.text === '' ? null : p.text,
      ...(p.profileName ? { profile_name: p.profileName } : {}),
      idempotencyKey: `gbid:${p.messageId}`,
    });
    await deps.conversations.setGbRefs(p.conversationId, {
      gbPersonId: r.gbPersonId,
      gbConversationId: r.gbConversationId,
      latestGbLeadId: r.gbLeadId,
    });
    await deps.outbox.enqueue({
      type: 'gb_record_inbound',
      idempotencyKey: `gbrec-in:${p.messageId}`,
      payload: { ...p, status: 'received' },
    });
    await deps.outbox.enqueue({
      type: 'telegram_enrich',
      idempotencyKey: `enrich:${p.messageId}`,
      payload: {
        conversationId: p.conversationId,
        messageId: p.messageId,
        leadOwner: r.leadOwner,
        trip: r.trip,
        guestFirstName: r.guestFirstName,
      },
    });
  };
}
