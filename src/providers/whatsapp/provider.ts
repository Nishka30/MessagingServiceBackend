import type {
  InboundEvent,
  MessagingProvider,
  OutboundMessage,
  SendResult,
} from '../provider.types.js';
import { parseWhatsAppWebhook } from './parse.js';
import { verifyWhatsAppSignature } from './signature.js';

export interface WhatsAppOptions {
  phoneNumberId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  defaultBrand: string;
  graphApiVersion?: string;
}

export class WhatsAppCloudProvider implements MessagingProvider {
  readonly name = 'whatsapp' as const;
  private readonly graphApiVersion: string;

  constructor(private readonly opts: WhatsAppOptions) {
    this.graphApiVersion = opts.graphApiVersion ?? 'v21.0';
  }

  verifyChallenge(query: Record<string, unknown>): string | null {
    const challenge = query['hub.challenge'];
    if (
      this.opts.verifyToken !== '' &&
      query['hub.mode'] === 'subscribe' &&
      query['hub.verify_token'] === this.opts.verifyToken &&
      typeof challenge === 'string'
    ) {
      return challenge;
    }
    return null;
  }

  verifySignature(rawBody: Buffer, header: string): boolean {
    return verifyWhatsAppSignature(rawBody, header, this.opts.appSecret);
  }

  parseInbound(body: unknown): InboundEvent[] {
    return parseWhatsAppWebhook(body, this.opts.defaultBrand);
  }

  async send(msg: OutboundMessage): Promise<SendResult> {
    const url = `https://graph.facebook.com/${this.graphApiVersion}/${this.opts.phoneNumberId}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000), // a hung Graph call must not block the worker; throw -> outbox retries
      headers: {
        Authorization: `Bearer ${this.opts.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: msg.to,
        type: 'text',
        text: { body: msg.text },
      }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`WhatsApp send failed: ${res.status} ${text}`);
    }
    const id = (JSON.parse(text) as { messages?: { id?: string }[] }).messages?.[0]?.id;
    if (!id) throw new Error(`WhatsApp send: no message id in response: ${text}`);
    return { providerMessageId: id };
  }
}
