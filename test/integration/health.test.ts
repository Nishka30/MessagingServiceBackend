import { describe, it, expect } from 'vitest';
import { buildApp } from '../../src/http/app.js';

describe('GET /health', () => {
  it('returns 200 {status:ok}', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});
