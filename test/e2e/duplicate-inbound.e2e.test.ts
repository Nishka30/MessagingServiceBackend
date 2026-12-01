import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { bootE2E, type E2E } from './helpers.js';
import { metaInboundText } from './fixtures/meta.js';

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

describe('duplicate Meta delivery', () => {
  it('same message id posted twice yields one message and one relay card', async () => {
    const body = metaInboundText('wamid.D1', 'Only once please');
    expect((await s.postMeta(body)).statusCode).toBe(200);
    expect((await s.postMeta(body)).statusCode).toBe(200);
    await s.drain();
    expect(await s.q("select * from messages where direction = 'inbound'")).toHaveLength(1);
    expect(s.telegram.sends).toHaveLength(1);
    expect(s.gb.records).toHaveLength(1);
  });

  it('a different message id is a separate message', async () => {
    await s.postMeta(metaInboundText('wamid.D2', 'one'));
    await s.postMeta(metaInboundText('wamid.D3', 'two'));
    await s.drain();
    expect(s.telegram.sends).toHaveLength(2);
  });
});
