import { describe, it, expect } from 'vitest';
import { buildApp } from '../../src/http/app.js';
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
  it('/health stays up without a checker', async () => {
    const app = buildApp({ logger });
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    await app.close();
  });
});
