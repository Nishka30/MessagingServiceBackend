import { personKey } from '../domain/person.js';
import type {
  AgentSettings, GuidedBoostClient, IdentifyRequest, IdentifyResult,
  RecordInboundRequest, RecordOutboundRequest, RecordResult, StatusUpdateRequest,
} from './client.js';

export type FakeRecord =
  | { direction: 'inbound'; gbMessageId: string; req: RecordInboundRequest }
  | { direction: 'outbound'; gbMessageId: string; req: RecordOutboundRequest };

/** Deterministic in-memory Guided Boost stand-in for local/dev/test runs. */
export class FakeGuidedBoostClient implements GuidedBoostClient {
  readonly records: FakeRecord[] = [];
  readonly statusUpdates: StatusUpdateRequest[] = [];
  private readonly people = new Map<string, IdentifyResult>();
  private readonly byIdempotencyKey = new Map<string, RecordResult>();
  private msgSeq = 0;

  constructor(
    private readonly agentSettings: AgentSettings = { telegramChatId: undefined },
    private readonly agentActive = false,
  ) {}

  async identifyGuest(req: IdentifyRequest): Promise<IdentifyResult> {
    const key = personKey(req.brand, req.phone);
    let found = this.people.get(key);
    if (!found) {
      const n = this.people.size + 1;
      found = { gbPersonId: `gb-person-${n}`, gbConversationId: `gb-conv-${n}`, gbLeadId: `gb-lead-${n}` };
      this.people.set(key, found);
    }
    return { ...found };
  }

  async recordInboundMessage(req: RecordInboundRequest): Promise<RecordResult> {
    return this.record(req.idempotencyKey, (gbMessageId) =>
      this.records.push({ direction: 'inbound', gbMessageId, req }));
  }

  async recordOutboundMessage(req: RecordOutboundRequest): Promise<RecordResult> {
    return this.record(req.idempotencyKey, (gbMessageId) =>
      this.records.push({ direction: 'outbound', gbMessageId, req }));
  }

  async updateMessageStatus(req: StatusUpdateRequest): Promise<void> {
    this.statusUpdates.push(req);
  }

  async getAgentMessagingSettings(_req?: { brand?: string }): Promise<AgentSettings> {
    return { ...this.agentSettings };
  }

  async getAgentActivity(_req?: { brand?: string; phone?: string }): Promise<{ activeWithin45Min: boolean }> {
    return { activeWithin45Min: this.agentActive };
  }

  private record(idempotencyKey: string | undefined, store: (id: string) => void): RecordResult {
    if (idempotencyKey) {
      const prior = this.byIdempotencyKey.get(idempotencyKey);
      if (prior) return { ...prior };
    }
    const result: RecordResult = { gbMessageId: `gb-msg-${++this.msgSeq}` };
    store(result.gbMessageId);
    if (idempotencyKey) this.byIdempotencyKey.set(idempotencyKey, result);
    return { ...result };
  }
}
