import type { MediaRef } from '../providers/provider.types.js';

// DTOs are the internal shapes our code passes; the wire mapping (snake_case etc.)
// lives only in http-client.ts and follows the verified Guided Boost contract.

export type GbMessageStatus = 'received' | 'sent' | 'delivered' | 'read' | 'failed';

export interface IdentifyRequest {
  brand: string;
  phone: string;
  text: string | null;
  profile_name?: string | null;
  idempotencyKey?: string;
}

export interface IdentifyResult {
  gbPersonId: string;
  gbConversationId: string;
  gbLeadId: string;
  matchedBy?: 'reference' | 'phone' | 'new';
  leadOwner?: string;
  trip?: string;
  guestFirstName?: string;
  agent?: Record<string, unknown>;
  agentActiveWithin45Min?: boolean;
}

export interface RecordInboundRequest {
  conversationId: string;
  leadId?: string;
  providerMessageId: string;
  text?: string;
  media?: MediaRef;
  sentAt?: string;
  status: string;
  idempotencyKey?: string;
}

export interface RecordOutboundRequest {
  conversationId: string;
  leadId?: string;
  providerMessageId: string;
  text?: string;
  sentAt?: string;
  status: string;
  agentEmail?: string;
  idempotencyKey?: string;
}

export interface RecordResult {
  gbMessageId: string;
}

export interface StatusUpdateRequest {
  providerMessageId: string;
  status: string;
  at?: string;
  error?: string;
  idempotencyKey?: string;
}

export interface GbAgent {
  agent_email: string;
  name: string | null;
  brands: string[];
  app: string;
  chat_id: string;
  enabled: boolean;
}

export interface AgentSettings {
  agents?: GbAgent[];
  /** agent_email of the chosen Phase-1 telegram agent (enabled, app=telegram). */
  telegramAgentEmail?: string;
  telegramChatId?: string;
  [k: string]: unknown;
}

export interface GuidedBoostClient {
  identifyGuest(req: IdentifyRequest): Promise<IdentifyResult>;
  recordInboundMessage(req: RecordInboundRequest): Promise<RecordResult>;
  recordOutboundMessage(req: RecordOutboundRequest): Promise<RecordResult>;
  updateMessageStatus(req: StatusUpdateRequest): Promise<void>;
  getAgentMessagingSettings(req?: { brand?: string }): Promise<AgentSettings>;
  getAgentActivity(req?: { brand?: string; phone?: string }): Promise<{ activeWithin45Min: boolean }>;
}
