import { describe, expect, it } from 'vitest';
import { parseWhatsAppWebhook } from '../../../../src/providers/whatsapp/parse.js';

const wrap = (value: object) => ({ object: 'whatsapp_business_account', entry: [{ id: 'e', changes: [{ field: 'messages', value }] }] });
const textMsg = (id: string) => ({ from: '4915', id, timestamp: '1700000000', type: 'text', text: { body: 'hi' } });

describe('parseWhatsAppWebhook', () => {
  it('parses a single text message', () => {
    const m = textMsg('wamid.1');
    const ev = parseWhatsAppWebhook(wrap({ messaging_product: 'whatsapp', messages: [m] }), 'acme');
    expect(ev).toHaveLength(1);
    expect(ev[0]).toEqual({
      kind: 'message',
      message: {
        provider: 'whatsapp', providerMessageId: 'wamid.1', from: '4915', brand: 'acme',
        text: 'hi', media: undefined, timestamp: new Date(1700000000 * 1000).toISOString(), raw: m,
      },
    });
  });
  it('parses two messages', () => {
    const ev = parseWhatsAppWebhook(wrap({ messages: [textMsg('a'), textMsg('b')] }), 'acme');
    expect(ev.map((e) => e.kind === 'message' && e.message.providerMessageId)).toEqual(['a', 'b']);
  });
  it('parses statuses', () => {
    const s = { id: 'wamid.1', status: 'delivered', timestamp: '1700000000', recipient_id: '4915' };
    const ev = parseWhatsAppWebhook(wrap({ statuses: [s] }), 'acme');
    expect(ev).toEqual([{ kind: 'status', status: {
      provider: 'whatsapp', providerMessageId: 'wamid.1', status: 'delivered',
      timestamp: new Date(1700000000 * 1000).toISOString(), raw: s } }]);
  });
  it('extracts profile name by wa_id, else first contact, else omits', () => {
    const contacts = [{ wa_id: '9999', profile: { name: 'Other' } }, { wa_id: '4915', profile: { name: 'Asha K' } }];
    const get = (v: object) => {
      const ev = parseWhatsAppWebhook(wrap(v), 'acme');
      return ev[0]!.kind === 'message' ? ev[0]!.message : null;
    };
    expect(get({ contacts, messages: [textMsg('a')] })?.profileName).toBe('Asha K');
    expect(get({ contacts: [{ wa_id: '1', profile: { name: 'First' } }], messages: [textMsg('a')] })?.profileName).toBe('First');
    expect(get({ messages: [textMsg('a')] }) && 'profileName' in get({ messages: [textMsg('a')] })!).toBe(false);
  });
  it('parses image media without text', () => {
    const m = { from: '4915', id: 'i1', timestamp: '1700000000', type: 'image', image: { id: 'media1', mime_type: 'image/jpeg', caption: 'cap' } };
    const ev = parseWhatsAppWebhook(wrap({ messages: [m] }), 'acme');
    const msg = ev[0]!.kind === 'message' ? ev[0]!.message : null;
    expect(msg?.text).toBeUndefined();
    expect(msg?.media).toEqual({ type: 'image', id: 'media1', mimeType: 'image/jpeg', filename: undefined, caption: 'cap' });
  });
  it('falls back to a valid ISO timestamp when timestamp is missing/NaN', () => {
    const ev = parseWhatsAppWebhook(wrap({ messages: [{ from: '1', id: 'x', type: 'text', text: { body: 'a' } }] }), 'acme');
    const ts = ev[0]!.kind === 'message' ? ev[0]!.message.timestamp : '';
    expect(Number.isNaN(new Date(ts).getTime())).toBe(false);
  });
  it('skips items without id / status', () => {
    const ev = parseWhatsAppWebhook(
      wrap({ messages: [{ from: '1', type: 'text', text: { body: 'a' } }], statuses: [{ id: 's1', timestamp: '1' }, { status: 'sent' }] }),
      'acme',
    );
    expect(ev).toEqual([]);
  });
  it('returns [] for empty/missing shapes', () => {
    expect(parseWhatsAppWebhook(wrap({}), 'acme')).toEqual([]);
    expect(parseWhatsAppWebhook({ entry: [] }, 'acme')).toEqual([]);
    expect(parseWhatsAppWebhook({}, 'acme')).toEqual([]);
    expect(parseWhatsAppWebhook(null, 'acme')).toEqual([]);
    expect(parseWhatsAppWebhook(wrap({ messages: [], statuses: [] }), 'acme')).toEqual([]);
  });
});

describe('missing from', () => {
  it('skips a message without a string from, keeps siblings', () => {
    const body = {
      entry: [{ changes: [{ value: { messages: [
        { id: 'wamid.nofrom', timestamp: '1700000000', type: 'text', text: { body: 'x' } },
        { id: 'wamid.ok', from: '15551234567', timestamp: '1700000000', type: 'text', text: { body: 'y' } },
      ] } }] }],
    };
    const ev = parseWhatsAppWebhook(body, 'b');
    expect(ev.map((e) => (e.kind === 'message' ? e.message.providerMessageId : ''))).toEqual(['wamid.ok']);
  });
});
