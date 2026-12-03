import { describe, it, expect } from 'vitest';
import { buildApp } from '../../src/http/app.js';
import { sql } from 'drizzle-orm';
import { getDb } from '../../src/db/client.js';
import { createLogger } from '../../src/logging/logger.js';

const logger = createLogger('silent');

describe('GET /ready', () => {
  it('200 when check passes', async () => {
    const app = buildApp({ logger, checkReady: async () => true });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready' });
    await app.close();
  });
  it('503 when check throws', async () => {
    const app = buildApp({ logger, checkReady: async () => { throw new Error('down'); } });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'not_ready' });
    await app.close();
  });
  it('503 when check returns false', async () => {
    const app = buildApp({ logger, checkReady: async () => false });
    expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(503);
    await app.close();
  });
  it('503 (not a hang) when the check never resolves', async () => {
    const app = buildApp({ logger, checkReady: () => new Promise<boolean>(() => {}), readyTimeoutMs: 50 });
    const t0 = Date.now();
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    expect(Date.now() - t0).toBeLessThan(1000);
    await app.close();
  });
  it('503 when the DB handle is closed', async () => {
    const h = await getDb({ DATABASE_URL: 'memory://' });
    const app = buildApp({
      logger,
      checkReady: async () => {
        await h.db.execute(sql`select 1`);
        return true;
      },
    });
    expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(200);
    await h.close();
    expect((await app.inject({ method: 'GET', url: '/ready' })).statusCode).toBe(503);
    await app.close();
  });
  it('/health stays up without a checker', async () => {
    const app = buildApp({ logger });
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    await app.close();
  });
});
