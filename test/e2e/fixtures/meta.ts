import { createHmac } from 'node:crypto';

export const WA_SECRET = 'e2e-app-secret';
export const WA_VERIFY_TOKEN = 'e2e-verify-token';
export const GUEST_PHONE = '15551234567';

/** Real-shaped Meta WhatsApp Cloud inbound text webhook. */
export function metaInboundText(id: string, body: string, from = GUEST_PHONE) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '1000000000001',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '15550001111', phone_number_id: 'pnid-1' },
              contacts: [{ profile: { name: 'Ada Guest' }, wa_id: from }],
              messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }],
            },
          },
        ],
      },
    ],
  };
}

export const signMeta = (raw: string) => 'sha256=' + createHmac('sha256', WA_SECRET).update(raw).digest('hex');
