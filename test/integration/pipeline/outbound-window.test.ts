import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { sql } from 'drizzle-orm';
import { setup, CHAT } from './helpers.js';
import { registerOutboundPipeline } from '../../../src/outbox/handlers/index.js';

let s: Awaited<ReturnType<typeof setup>>;
const waSends: { to: string; text: string }[] = [];
beforeAll(async () => {
  s = await setup();
  registerOutboundPipeline(s.registry, {
    db: s.h.db,
    outbox: s.outbox,
    gb: s.gb,
    telegram: s.telegram,
    agentChatId: CHAT,
    whatsapp: {
      send: async (m) => {
        waSends.push(m);
        return { providerMessageId: `wamid.out.${waSends.length}` };
      },
    },
  });
});
beforeEach(async () => {
  await s.reset();
  waSends.length = 0;
});
afterAll(async () => {
  await s.h.close();
});

const H = 3_600_000;
async function convo(lastInboundAgoMs: number | null): Promise<string> {
  const at = lastInboundAgoMs === null ? null : new Date(Date.now() - lastInboundAgoMs).toISOString();
  const r = await s.h.db.execute(
    sql`insert into conversations (brand, wa_phone, person_key, last_inbound_at)
        values ('Himalayan Wonders', '15550100', 'k1', ${at}::timestamptz) returning id`,
  );
  return (r as unknown as { rows: { id: string }[] }).rows[0]!.id;
}
const send = (conversationId: string, key = 'wasend:tg:1:1') =>
  s.outbox.enqueue({
    type: 'wa_send_outbound',
    payload: { conversationId, text: 'Hi guest' },
    idempotencyKey: key,
  });

describe('wa_send_outbound', () => {
  it('valid window: sends once, marks sent, enqueues gb record; re-run is idempotent', async () => {
    const id = await convo(1 * H);
    await send(id);
    await s.drain(4);
    expect(waSends).toEqual([{ to: '15550100', text: 'Hi guest' }]);
    const rows = await s.q("select * from messages where direction = 'outbound'");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('sent');
    expect(rows[0]!.provider_message_id).toBe('wamid.out.1');
    expect(rows[0]!.gb_message_id).toMatch(/^gb-msg-/);
    expect(await s.q("select * from outbox where type = 'gb_record_outbound'")).toHaveLength(1);

    // re-run the same job: no second send, no second row
    await s.h.db.execute(sql`update outbox set state = 'pending' where type = 'wa_send_outbound'`);
    await s.drain(2);
    expect(waSends).toHaveLength(1);
    expect(await s.q("select * from messages where direction = 'outbound'")).toHaveLength(1);
  });

  it('expired window: no Meta call, failed row, gb record, exact agent notice', async () => {
    const id = await convo(25 * H);
    await send(id);
    await s.drain(4);
    expect(waSends).toHaveLength(0);
    const rows = await s.q("select * from messages where direction = 'outbound'");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('failed');
    expect(rows[0]!.failure_reason).toBe('window_expired_no_template');
    expect(rows[0]!.gb_message_id).toMatch(/^gb-msg-/);
    const gbJob = (await s.q("select payload from outbox where type = 'gb_record_outbound'"))[0]!;
    expect(gbJob.payload).toMatchObject({ status: 'failed', failureReason: 'window_expired_no_template' });
    expect(s.telegram.sends).toEqual([
      {
        chatId: CHAT,
        text: '⛔ Reply not sent — the 24-hour WhatsApp window for 15550100 has expired and no approved template is available.',
      },
    ]);
  });

  it('expired when the guest never wrote (null last_inbound_at)', async () => {
    const id = await convo(null);
    await send(id);
    await s.drain(3);
    expect(waSends).toHaveLength(0);
    expect((await s.q("select status from messages where direction = 'outbound'"))[0]!.status).toBe('failed');
  });
});

describe('gb_record_outbound', () => {
  it('sets gb_message_id on the outbound row', async () => {
    const id = await convo(1 * H);
    await send(id, 'k-gb');
    await s.drain(4);
    expect((await s.q("select gb_message_id from messages where outbound_key = 'k-gb'"))[0]!.gb_message_id).toMatch(
      /^gb-msg-/,
    );
  });
});
