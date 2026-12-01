import type {
  AgentSettings, GuidedBoostClient, IdentifyRequest, IdentifyResult,
  RecordInboundRequest, RecordOutboundRequest, RecordResult, StatusUpdateRequest,
} from './client.js';

export class NotWiredError extends Error {
  constructor(message = "TODO: wire to David's contract") {
    super(message);
    this.name = 'NotWiredError';
  }
}

// ---------------------------------------------------------------------------
// adapter-owned: map to David's contract here
// This is the ONLY place request/response mapping and transport belong. When the
// real endpoints/auth/payloads arrive, implement these and nothing else changes.
// No endpoint is invented: every operation currently throws.
// ---------------------------------------------------------------------------
interface GbWire {
  identify(req: IdentifyRequest): Promise<IdentifyResult>;
  recordInbound(req: RecordInboundRequest): Promise<RecordResult>;
  recordOutbound(req: RecordOutboundRequest): Promise<RecordResult>;
  updateStatus(req: StatusUpdateRequest): Promise<void>;
  agentSettings(req: { brand: string }): Promise<AgentSettings>;
}

function notWired(): never {
  throw new NotWiredError("TODO: wire to David's contract");
}

const wire: GbWire = {
  identify: async () => notWired(),
  recordInbound: async () => notWired(),
  recordOutbound: async () => notWired(),
  updateStatus: async () => notWired(),
  agentSettings: async () => notWired(),
};
// ---------------------------------------------------------------------------

export class HttpGuidedBoostClient implements GuidedBoostClient {
  constructor(readonly opts: { baseUrl?: string; apiKey?: string }) {}

  identifyGuest(req: IdentifyRequest): Promise<IdentifyResult> { return wire.identify(req); }
  recordInboundMessage(req: RecordInboundRequest): Promise<RecordResult> { return wire.recordInbound(req); }
  recordOutboundMessage(req: RecordOutboundRequest): Promise<RecordResult> { return wire.recordOutbound(req); }
  updateMessageStatus(req: StatusUpdateRequest): Promise<void> { return wire.updateStatus(req); }
  getAgentMessagingSettings(req: { brand: string }): Promise<AgentSettings> { return wire.agentSettings(req); }
}
