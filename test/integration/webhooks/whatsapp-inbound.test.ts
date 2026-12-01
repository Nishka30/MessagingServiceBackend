import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { sql } from 'drizzle-orm';
import { getDb, type DbHandle } from '../../../src/db/client.js';
import { runMigrations } from '../../../src/db/migrate.js';
import { OutboxRepo } from '../../../src/outbox/repo.js';
import { InboundEventsRepo } from '../../../src/db/inbound-events.repo.js';
import { WhatsAppCloudProvider } from '../../../src/providers/whatsapp/provider.js';
import { buildApp } from '../../../src/http/app.js';

const SECRET = 'app-secret';
const TOKEN = 'verify-token';
let h: DbHandle;
let app: FastifyInstance;

let failKey: string | null = null;
let failing: InboundEventsRepo;
beforeEach(async () => {
  failKey = null;
  h = await getDb({ DATABASE_URL: 'memory://' });
  await runMigrations(h);
  const real = new InboundEventsRepo(h.db);
  failing = {
    insertIfNew: async (e, x) => {
      if (e.eventKey === failKey) throw new Error('db blip');
      return real.insertIfNew(e, x);
    },
  } as InboundEventsRepo;
  app = buildApp({
    logger: pino({ level: 'silent' }),
    whatsappProvider: new WhatsAppCloudProvider({
      phoneNumberId: 'p',
      accessToken: 't',
      appSecret: SECRET,
      verifyToken: TOKEN,
      defaultBrand: 'brand',
    }),
    db: h.db,
    inboundEventsRepo: failing,
    outboxRepo: new OutboxRepo(h.db),
  });
  await app.ready();
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const sign = (raw: string) => 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex');
const msg = (id: string) => ({
  from: '15551234567',
  id,
  timestamp: '1700000000',
  type: 'text',
  text: { body: 'hi' },
});
const payload = (value: Record<string, unknown>) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'e', changes: [{ field: 'messages', value }] }],
});
const post = (body: unknown, signature?: string) => {
  const raw = JSON.stringify(body);
  return app.inject({
    method: 'POST',
    url: '/webhooks/whatsapp',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? sign(raw) },
    payload: raw,
  });
};
const rows = async (table: string) =>
  ((await h.db.execute(sql.raw(`select * from ${table}`))) as unknown as { rows: Record<string, unknown>[] }).rows;

describe('GET /webhooks/whatsapp', () => {
  it('echoes challenge', async () => {
    const r = await app.inject({
      method: 'GET',
      url: `/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${TOKEN}&hub.challenge=abc123`,
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).toBe('abc123');
  });
  it('403 on wrong token', async () => {
    const r = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=abc',
    });
    expect(r.statusCode).toBe(403);
  });
});

describe('POST /webhooks/whatsapp', () => {
  it('401 on bad signature, persists nothing', async () => {
    const r = await post(payload({ messages: [msg('wamid.1')] }), 'sha256=deadbeef');
    expect(r.statusCode).toBe(401);
    expect(await rows('inbound_events')).toHaveLength(0);
    expect(await rows('outbox')).toHaveLength(0);
  });

  it('persists a single message and enqueues one job', async () => {
    const r = await post(payload({ messages: [msg('wamid.1')] }));
    expect(r.statusCode).toBe(200);
    const ev = await rows('inbound_events');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.event_key).toBe('msg:wamid.1');
    const jobs = await rows('outbox');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.type).toBe('process_inbound_whatsapp');
  });

  it('dedups the same message id', async () => {
    const body = payload({ messages: [msg('wamid.1')] });
    expect((await post(body)).statusCode).toBe(200);
    expect((await post(body)).statusCode).toBe(200);
    expect(await rows('inbound_events')).toHaveLength(1);
    expect(await rows('outbox')).toHaveLength(1);
  });

  it('two messages -> two rows and jobs', async () => {
    await post(payload({ messages: [msg('wamid.1'), msg('wamid.2')] }));
    expect(await rows('inbound_events')).toHaveLength(2);
    expect(await rows('outbox')).toHaveLength(2);
  });

  it('status-only payload', async () => {
    const r = await post(
      payload({ statuses: [{ id: 'wamid.9', status: 'delivered', timestamp: '1700000000' }] }),
    );
    expect(r.statusCode).toBe(200);
    const ev = await rows('inbound_events');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.event_key).toBe('status:wamid.9:delivered');
    const jobs = await rows('outbox');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.type).toBe('handle_whatsapp_status');
  });

  it('malformed item does not drop the valid sibling', async () => {
    const r = await post(payload({ messages: [null, msg('wamid.ok')] }));
    expect(r.statusCode).toBe(200);
    const ev = await rows('inbound_events');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.event_key).toBe('msg:wamid.ok');
    expect(await rows('outbox')).toHaveLength(1);
  });
  it('500 when one event fails, siblings still persisted, retry succeeds without duplicates', async () => {
    const body = payload({ messages: [msg('wamid.bad'), msg('wamid.good')] });
    failKey = 'msg:wamid.bad';
    expect((await post(body)).statusCode).toBe(500);
    let ev = await rows('inbound_events');
    expect(ev.map((e) => e.event_key)).toEqual(['msg:wamid.good']);
    expect(await rows('outbox')).toHaveLength(1);
    failKey = null;
    expect((await post(body)).statusCode).toBe(200);
    ev = await rows('inbound_events');
    expect(ev).toHaveLength(2);
    expect(await rows('outbox')).toHaveLength(2);
  });

  it('rolls back the inbound row if enqueue fails (atomic)', async () => {
    const orig = OutboxRepo.prototype.enqueue;
    OutboxRepo.prototype.enqueue = async () => {
      throw new Error('enqueue down');
    };
    try {
      expect((await post(payload({ messages: [msg('wamid.1')] }))).statusCode).toBe(500);
    } finally {
      OutboxRepo.prototype.enqueue = orig;
    }
    expect(await rows('inbound_events')).toHaveLength(0);
    expect((await post(payload({ messages: [msg('wamid.1')] }))).statusCode).toBe(200);
    expect(await rows('outbox')).toHaveLength(1);
  });

  it('skips items with no id', async () => {
    const r = await post(payload({ messages: [{ type: 'text', text: { body: 'x' } }, msg('wamid.ok')] }));
    expect(r.statusCode).toBe(200);
    expect(await rows('inbound_events')).toHaveLength(1);
  });

  it('signed payload that parses to zero events: persists a rawpost row, 200, no job; dedups on redelivery', async () => {
    const body = payload({ messages: [{ type: 'text', text: { body: 'no id' } }] });
    expect((await post(body)).statusCode).toBe(200);
    expect((await post(body)).statusCode).toBe(200);
    const ev = await rows('inbound_events');
    expect(ev).toHaveLength(1);
    expect(String(ev[0]!.event_key)).toMatch(/^rawpost:[0-9a-f]{64}$/);
    expect(ev[0]!.kind).toBe('unparsed');
    expect(ev[0]!.state).toBe('failed');
    expect(ev[0]!.last_error).toBe('no events parsed');
    expect(ev[0]!.raw_post).toEqual(body);
    expect(await rows('outbox')).toHaveLength(0);
  });
});
