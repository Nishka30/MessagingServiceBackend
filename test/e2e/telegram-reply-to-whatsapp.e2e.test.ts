import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { bootE2E, type E2E } from './helpers.js';
import { metaInboundText, GUEST_PHONE } from './fixtures/meta.js';
import { telegramReply, AGENT_CHAT } from './fixtures/telegram.js';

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

describe('Flow B: agent Telegram reply -> WhatsApp send -> GB outbound record', () => {
  it('sends the agent text to the guest and records it', async () => {
    expect((await s.postMeta(metaInboundText('wamid.B1', 'Hello'))).statusCode).toBe(200);
    await s.drain();
    const relay = (await s.q("select * from telegram_relays where kind = 'relay'"))[0]!;

    const r = await s.postTelegram(
      telegramReply({
        updateId: 1,
        messageId: 7,
        replyToMessageId: Number(relay.telegram_message_id),
        text: 'Yes, we are open!',
      }),
    );
    expect(r.statusCode).toBe(200);
    await s.drain();

    expect(s.waSends).toEqual([{ to: GUEST_PHONE, text: 'Yes, we are open!' }]);
    const out = await s.q("select * from messages where direction = 'outbound'");
    expect(out).toHaveLength(1);
    expect(out[0]!.status).toBe('sent');
    expect(out[0]!.gb_message_id).toMatch(/^gb-msg-/);
    expect(s.gb.records.filter((x) => x.direction === 'outbound')).toHaveLength(1);
  });

  it('ignores a reply from a non-agent chat', async () => {
    await s.postMeta(metaInboundText('wamid.B2', 'Hello'));
    await s.drain();
    const relay = (await s.q("select * from telegram_relays where kind = 'relay'"))[0]!;
    const r = await s.postTelegram(
      telegramReply({
        updateId: 2,
        messageId: 8,
        replyToMessageId: Number(relay.telegram_message_id),
        text: 'evil',
        chatId: AGENT_CHAT - 1,
      }),
    );
    expect(r.statusCode).toBe(200);
    await s.drain();
    expect(s.waSends).toHaveLength(0);
  });
});
