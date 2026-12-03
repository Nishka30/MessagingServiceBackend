import { describe, it, expect } from 'vitest';
import { buildApp } from '../../src/http/app.js';
import { createLogger } from '../../src/logging/logger.js';

describe('GET /health', () => {
  it('returns 200 {status:ok}', async () => {
    const app = buildApp({ logger: createLogger('silent') });
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});
