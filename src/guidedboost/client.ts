import type { MediaRef } from '../providers/provider.types.js';

// All DTO fields below are provisional and adapter-owned: they describe the
// internal shapes our code passes, not a real Guided Boost endpoint or payload.

// adapter-owned: finalize field mapping against David's contract
export interface IdentifyRequest {
  brand: string;
  phone: string;
  text: string;
  idempotencyKey?: string;
}

// adapter-owned: finalize field mapping against David's contract
export interface IdentifyResult {
  gbPersonId: string;
  gbConversationId: string;
  gbLeadId: string;
  leadOwner?: string;
  trip?: string;
  guestFirstName?: string;
  agent?: Record<string, unknown>;
  agentActiveWithin45Min?: boolean;
}

// adapter-owned: finalize field mapping against David's contract
export interface RecordInboundRequest {
  brand: string;
  phone: string;
  gbConversationId?: string;
  providerMessageId: string;
  text?: string;
  media?: MediaRef;
  status: string;
  idempotencyKey?: string;
}

// adapter-owned: finalize field mapping against David's contract
export interface RecordOutboundRequest {
  brand: string;
  phone: string;
  gbConversationId?: string;
  providerMessageId?: string;
  text: string;
  status: string;
  failureReason?: string;
  idempotencyKey?: string;
}

// adapter-owned: finalize field mapping against David's contract
export interface RecordResult {
  gbMessageId: string;
}

// adapter-owned: finalize field mapping against David's contract
export interface StatusUpdateRequest {
  gbMessageId?: string;
  providerMessageId: string;
  status: string;
  idempotencyKey?: string;
}

// adapter-owned: finalize field mapping against David's contract
export interface AgentSettings {
  telegramChatId?: string;
  [k: string]: unknown;
}

export interface GuidedBoostClient {
  identifyGuest(req: IdentifyRequest): Promise<IdentifyResult>;
  recordInboundMessage(req: RecordInboundRequest): Promise<RecordResult>;
  recordOutboundMessage(req: RecordOutboundRequest): Promise<RecordResult>;
  updateMessageStatus(req: StatusUpdateRequest): Promise<void>;
  getAgentMessagingSettings(req: { brand: string }): Promise<AgentSettings>;
  getAgentActivity(req: { brand: string; phone: string }): Promise<{ activeWithin45Min: boolean }>;
}
