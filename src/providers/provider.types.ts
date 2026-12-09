export type ProviderName = 'whatsapp' | 'telegram';

export interface MediaRef {
  type: string;
  /** Provider media handle to download later (Meta Cloud API). */
  id?: string;
  /** Direct media URL (Twilio hosts media at a URL instead of an id; requires Basic auth to fetch). */
  url?: string;
  mimeType?: string;
  filename?: string;
  caption?: string;
}

export interface InboundMessage {
  provider: ProviderName;
  providerMessageId: string;
  from: string;
  brand: string;
  text?: string;
  media?: MediaRef;
  /** WhatsApp profile name of the sender, when the provider supplies it (best-effort). */
  profileName?: string;
  timestamp: string;
  raw: unknown;
}

export type MessageStatus = 'sent' | 'delivered' | 'read' | 'failed';

export interface InboundStatus {
  provider: ProviderName;
  providerMessageId: string;
  status: MessageStatus;
  timestamp: string;
  raw: unknown;
}

export type InboundEvent =
  | { kind: 'message'; message: InboundMessage }
  | { kind: 'status'; status: InboundStatus };

export interface OutboundMessage {
  to: string;
  text: string;
  // template support deferred to a later phase
}

export interface SendResult {
  providerMessageId: string;
}

// Provider-specific webhook verification lives on the concrete providers, not here.
export interface MessagingProvider {
  readonly name: ProviderName;
  parseInbound(body: unknown): InboundEvent[];
  send(msg: OutboundMessage): Promise<SendResult>;
}
