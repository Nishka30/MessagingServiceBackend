import nock from 'nock';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WhatsAppCloudProvider } from '../../../../src/providers/whatsapp/provider.js';

const p = new WhatsAppCloudProvider({
  phoneNumberId: '123', accessToken: 'tok', appSecret: 's', verifyToken: 'vt', defaultBrand: 'acme',
});

beforeAll(() => nock.disableNetConnect());
afterEach(() => nock.cleanAll());

describe('send', () => {
  it('posts text and returns provider id', async () => {
    const scope = nock('https://graph.facebook.com', { reqheaders: { authorization: 'Bearer tok', 'content-type': 'application/json' } })
      .post('/v21.0/123/messages', { messaging_product: 'whatsapp', to: '4915', type: 'text', text: { body: 'yo' } })
      .reply(200, { messages: [{ id: 'wamid.X' }] });
    await expect(p.send({ to: '4915', text: 'yo' })).resolves.toEqual({ providerMessageId: 'wamid.X' });
    expect(scope.isDone()).toBe(true);
  });
  it('throws with status and body on non-2xx', async () => {
    nock('https://graph.facebook.com').post('/v21.0/123/messages').reply(400, { error: { message: 'bad' } });
    await expect(p.send({ to: '1', text: 'x' })).rejects.toThrow(/400.*bad/s);
  });
});

describe('send error status', () => {
  it('attaches the HTTP status to the thrown error', async () => {
    nock('https://graph.facebook.com').post('/v21.0/123/messages').reply(503, 'down');
    await expect(p.send({ to: '1', text: 'x' })).rejects.toMatchObject({ status: 503 });
  });
});
