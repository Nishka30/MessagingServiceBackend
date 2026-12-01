import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { sql } from 'drizzle-orm';
import { setup, CHAT } from './helpers.js';
import { registerOutboundPipeline } from '../../../src/outbox/handlers/index.js';

let s: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  s = await setup();
  registerOutboundPipeline(s.registry, {
    db: s.h.db,
    outbox: s.outbox,
    gb: s.gb,
    telegram: s.telegram,
    agentChatId: CHAT,
    whatsapp: { send: async () => ({ providerMessageId: 'x' }) },
  });
});
beforeEach(async () => {
  await s.reset();
  s.gb.statusUpdates.length = 0;
});
afterAll(async () => {
  await s.h.close();
});

async function seedOutbound(pid: string): Promise<void> {
  const c = await s.h.db.execute(
    sql`insert into conversations (brand, wa_phone, person_key) values ('Himalayan Wonders', '15550100', 'k1') returning id`,
  );
  const id = (c as unknown as { rows: { id: string }[] }).rows[0]!.id;
  await s.h.db.execute(
    sql`insert into messages (conversation_id, direction, provider, provider_message_id, text, status, outbound_key)
        values (${id}, 'outbound', 'whatsapp', ${pid}, 'hi', 'sent', ${'k-' + pid})`,
  );
}
const status = (pid: string, st: string) =>
  s.outbox.enqueue({
    type: 'handle_whatsapp_status',
    payload: { inboundEventId: 'e1', status: { provider: 'whatsapp', providerMessageId: pid, status: st, timestamp: '1', raw: {} } },
    idempotencyKey: `status:${pid}:${st}`,
  });

describe('whatsapp status propagation', () => {
  it('delivered updates the message and enqueues gb_update_status, which reaches GB', async () => {
    await seedOutbound('wamid.A');
    await status('wamid.A', 'delivered');
    await s.drain(4);
    const rows = await s.q("select * from messages where provider_message_id = 'wamid.A'");
    expect(rows[0]!.status).toBe('delivered');
    expect(rows[0]!.status_updated_at).toBeTruthy();
    const jobs = await s.q("select * from outbox where type = 'gb_update_status'");
    expect(jobs).toHaveLength(1);
    expect(s.gb.statusUpdates).toEqual([
      expect.objectContaining({
        providerMessageId: 'wamid.A',
        status: 'delivered',
        idempotencyKey: 'gbstatus:wamid.A:delivered',
      }),
    ]);
  });

  it('failed sets status failed', async () => {
    await seedOutbound('wamid.B');
    await status('wamid.B', 'failed');
    await s.drain(4);
    const rows = await s.q("select status from messages where provider_message_id = 'wamid.B'");
    expect(rows[0]!.status).toBe('failed');
  });

  it('unknown provider id is acked without error and no gb job', async () => {
    await status('wamid.NOPE', 'read');
    await s.drain(4);
    const o = await s.q("select type, state from outbox where type = 'handle_whatsapp_status'");
    expect(o).toHaveLength(1);
    expect(o[0]!.state).toBe('succeeded');
    expect(await s.q("select * from outbox where type = 'gb_update_status'")).toHaveLength(0);
    expect(s.gb.statusUpdates).toHaveLength(0);
  });

  it('does not downgrade: delivered after read is ignored; failed is never overwritten', async () => {
    await seedOutbound('wamid.C');
    await status('wamid.C', 'read');
    await s.drain(3);
    await status('wamid.C', 'delivered');
    await s.drain(3);
    const q = async () => (await s.q("select status from messages where provider_message_id = 'wamid.C'"))[0]!.status;
    expect(await q()).toBe('read');
    await s.h.db.execute(sql`update messages set status = 'failed' where provider_message_id = 'wamid.C'`);
    await status('wamid.C', 'read');
    await s.drain(3);
    expect(await q()).toBe('failed');
  });
});
