import type { InboundEvent, MessageStatus } from '../provider.types.js';
import type { WaMedia, WaWebhook } from './types.js';

const iso = (ts: unknown): string => {
  const d = new Date(Number(ts) * 1000);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
};

/** Per-item failures are isolated: a malformed message/status is skipped, siblings survive. */
export function parseWhatsAppWebhook(body: unknown, defaultBrand: string): InboundEvent[] {
  const events: InboundEvent[] = [];
  const entries = (body as WaWebhook | null)?.entry;
  if (!Array.isArray(entries)) return events;

  for (const entry of entries) {
    for (const change of entry?.changes ?? []) {
      const value = change?.value;
      for (const m of value?.messages ?? []) {
        try {
          if (typeof m?.id !== 'string' || !m.id || typeof m.from !== 'string' || !m.from) continue;
          const isText = m.type === 'text';
          const mediaObj = isText ? undefined : (m[m.type] as WaMedia | undefined);
          events.push({
            kind: 'message',
            message: {
              provider: 'whatsapp',
              providerMessageId: m.id,
              from: m.from,
              brand: defaultBrand,
              text: isText ? m.text?.body : undefined,
              media: isText
                ? undefined
                : {
                    type: m.type,
                    id: mediaObj?.id,
                    mimeType: mediaObj?.mime_type,
                    filename: mediaObj?.filename,
                    caption: mediaObj?.caption,
                  },
              timestamp: iso(m.timestamp),
              raw: m,
            },
          });
        } catch {
          // malformed message item: skip, keep siblings
        }
      }
      for (const s of value?.statuses ?? []) {
        try {
          if (typeof s?.id !== 'string' || !s.id || typeof s.status !== 'string' || !s.status) continue;
          events.push({
            kind: 'status',
            status: {
              provider: 'whatsapp',
              providerMessageId: s.id,
              status: s.status as MessageStatus,
              timestamp: iso(s.timestamp),
              raw: s,
            },
          });
        } catch {
          // malformed status item: skip
        }
      }
    }
  }
  return events;
}
