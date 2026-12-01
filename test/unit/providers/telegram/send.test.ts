import nock from 'nock';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TelegramProvider } from '../../../../src/providers/telegram/provider.js';

const p = new TelegramProvider({ botToken: 'TOK', webhookSecret: 's' });
beforeAll(() => nock.disableNetConnect());
afterEach(() => nock.cleanAll());

describe('send', () => {
  it('posts sendMessage and returns messageId', async () => {
    const scope = nock('https://api.telegram.org').post('/botTOK/sendMessage', { chat_id: 42, text: 'yo' })
      .reply(200, { ok: true, result: { message_id: 99 } });
    await expect(p.send(42, 'yo')).resolves.toEqual({ messageId: 99 });
    expect(scope.isDone()).toBe(true);
  });
  it('throws on non-2xx', async () => {
    nock('https://api.telegram.org').post('/botTOK/sendMessage').reply(400, { ok: false, description: 'bad' });
    await expect(p.send(1, 'x')).rejects.toThrow(/400.*bad/s);
  });
  it('throws on ok:false', async () => {
    nock('https://api.telegram.org').post('/botTOK/sendMessage').reply(200, { ok: false, description: 'nope' });
    await expect(p.send(1, 'x')).rejects.toThrow(/nope/);
  });
});

describe('editMessage', () => {
  it('posts editMessageText', async () => {
    const scope = nock('https://api.telegram.org').post('/botTOK/editMessageText', { chat_id: 42, message_id: 9, text: 'new' })
      .reply(200, { ok: true, result: {} });
    await expect(p.editMessage(42, 9, 'new')).resolves.toBeUndefined();
    expect(scope.isDone()).toBe(true);
  });
  it('throws on ok:false', async () => {
    nock('https://api.telegram.org').post('/botTOK/editMessageText').reply(200, { ok: false, description: 'nope' });
    await expect(p.editMessage(1, 2, 'x')).rejects.toThrow(/nope/);
  });
});

describe('timeout', () => {
  it('passes an abort signal to fetch', async () => {
    const orig = globalThis.fetch;
    let sig: unknown;
    globalThis.fetch = (async (_u: unknown, init?: RequestInit) => {
      sig = init?.signal;
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
    }) as typeof fetch;
    try {
      await p.send(1, 'x');
    } finally {
      globalThis.fetch = orig;
    }
    expect(sig).toBeInstanceOf(AbortSignal);
  });
});
