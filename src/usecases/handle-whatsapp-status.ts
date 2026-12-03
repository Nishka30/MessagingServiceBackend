import type { MessagesRepo } from '../db/messages.repo.js';
import type { OutboxHandler } from '../outbox/registry.js';
import type { OutboxRepo } from '../outbox/repo.js';

export interface HandleWhatsappStatusDeps {
  messages: MessagesRepo;
  outbox: OutboxRepo;
  logger?: { info: (obj: object, msg: string) => void };
}

/** Payload as enqueued by the WhatsApp webhook: { inboundEventId, status: { providerMessageId, status, ... } }. */
export function makeHandleWhatsappStatus(deps: HandleWhatsappStatusDeps): OutboxHandler {
  return async (job) => {
    const p = job.payload as { status: { providerMessageId: string; status: string; timestamp?: string } };
    const { providerMessageId, status, timestamp } = p.status;
    const row = await deps.messages.updateStatusByProviderId(providerMessageId, status);
    if (!row) {
      // Unknown id (not ours, or raced ahead of the send row): ack and drop rather than dead-letter.
      deps.logger?.info({ providerMessageId, status }, 'whatsapp status for unknown message; dropped');
      return;
    }
    await deps.outbox.enqueue({
      type: 'gb_update_status',
      payload: { providerMessageId, status, ...(timestamp ? { at: timestamp } : {}) },
      idempotencyKey: `gbstatus:${providerMessageId}:${status}`,
    });
  };
}
