import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { bootE2E, type E2E } from './helpers.js';
import { metaInboundText, GUEST_PHONE } from './fixtures/meta.js';

let s: E2E;
beforeAll(async () => {
  s = await bootE2E();
});
beforeEach(async () => {
  await s.reset();
});
afterAll(async () => {
  await s.close();
});

describe('Flow A: Meta inbound -> identify -> record -> Telegram relay', () => {
  it('delivers a full relay card and records to Guided Boost', async () => {
    const identify: unknown[] = [];
    const orig = s.gb.identifyGuest.bind(s.gb);
    s.gb.identifyGuest = async (r) => {
      identify.push(r);
      return orig(r);
    };

    const r = await s.postMeta(metaInboundText('wamid.A1', 'Is the Everest trek open in May?'));
    expect(r.statusCode).toBe(200);
    await s.drain();

    const msgs = await s.q("select * from messages where direction = 'inbound'");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.gb_message_id).toMatch(/^gb-msg-/);
    expect(identify).toHaveLength(1);
    expect(s.gb.records.filter((x) => x.direction === 'inbound')).toHaveLength(1);

    expect(s.telegram.sends).toHaveLength(1);
    const card = s.telegram.sends[0]!.text;
    expect(card).toContain(GUEST_PHONE);
    expect(card).toContain('Is the Everest trek open in May?');
    expect(card).toContain('#conv:');
    s.gb.identifyGuest = orig;
  });
});
