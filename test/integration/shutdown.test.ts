import { describe, it, expect, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { Writable } from 'node:stream';
import pino from 'pino';
import { buildApp } from '../../src/http/app.js';
import { InboundEventsRepo } from '../../src/db/inbound-events.repo.js';
import { WhatsAppCloudProvider } from '../../src/providers/whatsapp/provider.js';
import { OutboxWorker } from '../../src/outbox/worker.js';
import { createShutdown } from '../../src/lifecycle/shutdown.js';
import { setup } from './pipeline/helpers.js';

const silent = pino({ level: 'silent' });

describe('createShutdown', () => {
  it('stops HTTP, then drains the worker, then closes the DB, once', async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const shutdown = createShutdown({
      app: { close: async () => void order.push('app') },
      worker: {
        stop: async () => {
          order.push('worker:begin');
          await gate;
          order.push('worker:end');
        },
      },
      db: { close: async () => void order.push('db') },
      logger: silent,
    });
    const p1 = shutdown();
    const p2 = shutdown(); // idempotent
    await new Promise((r) => setTimeout(r, 30));
    expect(order).toEqual(['app', 'worker:begin']); // db must wait for the drain
    release();
    await Promise.all([p1, p2]);
    expect(order).toEqual(['app', 'worker:begin', 'worker:end', 'db']);
  });

  it('still closes the DB if an earlier step throws', async () => {
    const close = vi.fn(async () => {});
    const shutdown = createShutdown({
      app: {
        close: async () => {
          throw new Error('x');
        },
      },
      worker: { stop: async () => {} },
      db: { close },
      logger: silent,
    });
    await shutdown();
    expect(close).toHaveBeenCalled();
  });
});

describe('correlation id', () => {
  it('flows inbound request -> outbox payloads -> worker logs', async () => {
    const s = await setup();
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
      write(chunk, _e, cb) {
        lines.push(JSON.parse(String(chunk)));
        cb();
      },
    });
    const logger = pino({ level: 'info' }, stream);
    const SECRET = 's';
    const app = buildApp({
      logger: silent,
      whatsappProvider: new WhatsAppCloudProvider({
        phoneNumberId: 'p',
        accessToken: 't',
        appSecret: SECRET,
        verifyToken: 'v',
        defaultBrand: 'b',
      }),
      db: s.h.db,
      inboundEventsRepo: new InboundEventsRepo(s.h.db),
      outboxRepo: s.outbox,
    });
    const raw = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [{ from: '15551234567', id: 'wamid.C1', timestamp: '1700000000', type: 'text', text: { body: 'hi' } }],
              },
            },
          ],
        },
      ],
    });
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-correlation-id': 'corr-123',
        'x-hub-signature-256': 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex'),
      },
      payload: raw,
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-correlation-id']).toBe('corr-123');
    const [job] = await s.q("select payload from outbox where type = 'process_inbound_whatsapp'");
    expect((job!.payload as { correlationId?: string }).correlationId).toBe('corr-123');

    const worker = new OutboxWorker({
      repo: s.outbox,
      registry: s.registry,
      alerter: { alert: async () => {} },
      logger,
      maxAttempts: 8,
      backoffBaseMs: 1000,
      pollIntervalMs: 10,
    });
    for (let i = 1; i <= 4; i++) await worker.runOnce(new Date(Date.now() + i * 3_600_000));
    const types = new Set(lines.filter((l) => l.correlationId === 'corr-123').map((l) => l.type));
    // downstream jobs spawned by the handler carry the same id
    expect(types.has('process_inbound_whatsapp')).toBe(true);
    expect(types.has('relay_to_telegram')).toBe(true);
    expect(types.has('gb_identify')).toBe(true);
    await app.close();
    await s.h.close();
  });

  it('worker.stop() drains in-flight work then halts', async () => {
    const s = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started = 0;
    s.registry.register('relay_to_telegram', async () => {
      started++;
      await gate;
    });
    const worker = new OutboxWorker({
      repo: s.outbox,
      registry: s.registry,
      alerter: { alert: async () => {} },
      logger: silent,
      maxAttempts: 8,
      backoffBaseMs: 1000,
      pollIntervalMs: 10,
    });
    const { id } = await s.outbox.enqueue({ type: 'relay_to_telegram', payload: {} });
    worker.start();
    await vi.waitFor(() => expect(started).toBe(1));
    let done = false;
    const stopping = worker.stop().then(() => (done = true));
    await new Promise((r) => setTimeout(r, 40));
    expect(done).toBe(false);
    release();
    await stopping;
    expect((await s.outbox.getById(id))!.state).toBe('succeeded');
    await s.outbox.enqueue({ type: 'relay_to_telegram', payload: {} });
    await new Promise((r) => setTimeout(r, 60));
    expect(started).toBe(1);
    await s.h.close();
  });
});
