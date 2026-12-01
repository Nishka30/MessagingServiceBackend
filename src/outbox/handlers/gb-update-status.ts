import type { GuidedBoostClient } from '../../guidedboost/client.js';
import type { OutboxHandler } from '../registry.js';

export function makeGbUpdateStatus(deps: { gb: GuidedBoostClient }): OutboxHandler {
  return async (job) => {
    const p = job.payload as { providerMessageId: string; status: string; gbMessageId?: string };
    await deps.gb.updateMessageStatus({
      providerMessageId: p.providerMessageId,
      status: p.status,
      gbMessageId: p.gbMessageId,
      idempotencyKey: `gbstatus:${p.providerMessageId}:${p.status}`,
    });
  };
}
