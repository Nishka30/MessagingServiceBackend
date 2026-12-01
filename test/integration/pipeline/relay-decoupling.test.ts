import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { setup, inbound } from './helpers.js';

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  s = await setup();
});
beforeEach(async () => {
  await s.reset();
});
afterAll(async () => {
  await s.h.close();
});

describe('relay is independent of Guided Boost', () => {
  it('still relays to Telegram and writes the mapping when identify fails', async () => {
    s.gb.identifyGuest = async () => {
      throw new Error('GB down');
    };
    await s.outbox.enqueue({
      type: 'process_inbound_whatsapp',
      payload: { inboundEventId: 'e', message: inbound() },
    });
    await s.drain(4);
    expect(s.telegram.sends).toHaveLength(1);
    expect(await s.q('select * from telegram_relays')).toHaveLength(1);
    const relay = (await s.q("select state from outbox where type = 'relay_to_telegram'"))[0]!;
    expect(relay.state).toBe('succeeded');
    const ident = (await s.q("select state from outbox where type = 'gb_identify'"))[0]!;
    expect(ident.state).not.toBe('succeeded');
    expect(await s.q("select 1 from outbox where type = 'telegram_enrich'")).toHaveLength(0);
  });
});
