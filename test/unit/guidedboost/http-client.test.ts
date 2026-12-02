import nock from 'nock';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { HttpGuidedBoostClient } from '../../../src/guidedboost/http-client.js';
import { FakeGuidedBoostClient } from '../../../src/guidedboost/fake-client.js';

const BASE = 'https://gb.example.test';
const KEY = 'test-key';
const hdrs = { reqheaders: { 'x-lead-api-key': KEY, accept: 'application/json' } };
const mk = (agentId?: string) => new HttpGuidedBoostClient({ baseUrl: `${BASE}/`, apiKey: KEY, agentId });
const gb = () => nock(BASE, hdrs);

beforeAll(() => nock.disableNetConnect());
afterEach(() => nock.cleanAll());

const identifyOk = {
  conversationId: 'c1', person: { id: 'p1', firstName: 'Asha' },
  lead: { id: 'l1', owner: 'sam' }, trip: 'Everest', agentActiveWithin45Min: true,
};

describe('identify', () => {
  it('serializes exactly and maps the response', async () => {
    const scope = gb().post('/api/messaging/identify', { brand: 'B', phone: '+1', text: 'hi' })
      .matchHeader('content-type', 'application/json').reply(200, identifyOk);
    const r = await mk().identifyGuest({ brand: 'B', phone: '+1', text: 'hi' });
    expect(r).toEqual({
      gbConversationId: 'c1', gbPersonId: 'p1', guestFirstName: 'Asha',
      gbLeadId: 'l1', leadOwner: 'sam', trip: 'Everest', agentActiveWithin45Min: true,
    });
    scope.done();
  });
  it('parses a brand-new-lead shaped response (optional fields absent/null)', async () => {
    gb().post('/api/messaging/identify').reply(200, {
      conversationId: 'c2', person: { id: 'p2' }, lead: { id: 'l2', owner: null }, trip: null,
    });
    const r = await mk().identifyGuest({ brand: 'B', phone: '+2', text: 'hello' });
    expect(r.gbLeadId).toBe('l2');
    expect(r.leadOwner).toBeUndefined();
    expect(r.trip).toBeUndefined();
    expect(r.guestFirstName).toBeUndefined();
    expect(r.agentActiveWithin45Min).toBeUndefined();
  });
  it.each([
    ['conversationId', { person: { id: 'p' }, lead: { id: 'l' } }],
    ['person.id', { conversationId: 'c', person: {}, lead: { id: 'l' } }],
    ['lead.id', { conversationId: 'c', person: { id: 'p' }, lead: {} }],
  ])('throws when %s missing', async (_n, body) => {
    gb().post('/api/messaging/identify').reply(200, body);
    await expect(mk().identifyGuest({ brand: 'B', phone: '1', text: 't' })).rejects.toThrow(/malformed/);
  });
});

describe('record messages', () => {
  it('inbound: body carries Meta messageId (dedup key); maps gbMessageId', async () => {
    const media = { kind: 'image', providerMediaId: 'm1' } as never;
    const scope = gb().post('/api/messaging/messages', {
      direction: 'inbound', brand: 'B', phone: '+1', conversationId: 'c1',
      messageId: 'wamid.1', text: null, media, status: 'received',
    }).matchHeader('content-type', /application\/json/).reply(200, { messageId: 'gbm-1' });
    const r = await mk().recordInboundMessage({
      brand: 'B', phone: '+1', gbConversationId: 'c1', providerMessageId: 'wamid.1', media, status: 'received',
    });
    expect(r).toEqual({ gbMessageId: 'gbm-1' });
    scope.done();
  });
  it('inbound: nulls for absent conversation/text/media', async () => {
    const scope = gb().post('/api/messaging/messages', {
      direction: 'inbound', brand: 'B', phone: '+1', conversationId: null,
      messageId: 'w2', text: 'yo', media: null, status: 'received',
    }).matchHeader('content-type', /application\/json/).reply(200, { messageId: 'g2' });
    await mk().recordInboundMessage({ brand: 'B', phone: '+1', providerMessageId: 'w2', text: 'yo', status: 'received' });
    scope.done();
  });
  it('outbound: includes agent when configured', async () => {
    const scope = gb().post('/api/messaging/messages', {
      direction: 'outbound', brand: 'B', phone: '+1', conversationId: 'c1',
      messageId: 'wamid.9', text: 'out', status: 'sent', failureReason: null, agent: 'agent-7',
    }).matchHeader('content-type', /application\/json/).reply(200, { messageId: 'gbm-9' });
    const r = await mk('agent-7').recordOutboundMessage({
      brand: 'B', phone: '+1', gbConversationId: 'c1', providerMessageId: 'wamid.9', text: 'out', status: 'sent',
    });
    expect(r.gbMessageId).toBe('gbm-9');
    scope.done();
  });
  it('outbound: omits agent when not configured; nulls for absent fields', async () => {
    let captured: Record<string, unknown> | undefined;
    gb().post('/api/messaging/messages', (b) => { captured = b as Record<string, unknown>; return true; })
      .matchHeader('content-type', /application\/json/)
      .reply(200, { messageId: 'gbm-10' });
    await mk().recordOutboundMessage({ brand: 'B', phone: '+1', text: 'x', status: 'failed', failureReason: 'boom' });
    expect(captured).toEqual({
      direction: 'outbound', brand: 'B', phone: '+1', conversationId: null,
      messageId: null, text: 'x', status: 'failed', failureReason: 'boom',
    });
    expect('agent' in captured!).toBe(false);
  });
  it('throws on a record response without messageId', async () => {
    gb().post('/api/messaging/messages').reply(200, {});
    await expect(mk().recordInboundMessage({ brand: 'B', phone: '1', providerMessageId: 'w', status: 's' }))
      .rejects.toThrow(/malformed/);
  });
});

describe('updateMessageStatus', () => {
  it('serializes and resolves; a repeated update is the same normal call', async () => {
    const body = { messageId: 'wamid.1', status: 'delivered', gbMessageId: 'gbm-1' };
    const scope = gb().post('/api/messaging/status', body).matchHeader('content-type', /application\/json/).times(2).reply(200, {});
    const c = mk();
    const req = { providerMessageId: 'wamid.1', status: 'delivered', gbMessageId: 'gbm-1' };
    await expect(c.updateMessageStatus(req)).resolves.toBeUndefined();
    await expect(c.updateMessageStatus(req)).resolves.toBeUndefined();
    scope.done();
  });
  it('sends gbMessageId null when absent; empty 2xx body ok', async () => {
    const scope = gb().post('/api/messaging/status', { messageId: 'w', status: 'read', gbMessageId: null }).matchHeader('content-type', /application\/json/).reply(204);
    await mk().updateMessageStatus({ providerMessageId: 'w', status: 'read' });
    scope.done();
  });
});

describe('agent settings and activity', () => {
  it('settings: GET with encoded brand; empty {} does not throw', async () => {
    const scope = gb().get('/api/messaging/agent-settings').query({ brand: 'Himalayan Wonders' }).reply(200, {});
    await expect(mk().getAgentMessagingSettings({ brand: 'Himalayan Wonders' })).resolves.toEqual({});
    scope.done();
  });
  it('settings: returns object as-is', async () => {
    gb().get('/api/messaging/agent-settings').query(true).reply(200, { telegramChatId: '42' });
    expect((await mk().getAgentMessagingSettings({ brand: 'B' })).telegramChatId).toBe('42');
  });
  it('activity: GET with encoded query; maps boolean; defaults false', async () => {
    const scope = gb().get('/api/messaging/activity?brand=H%20W&phone=%2B1555').reply(200, { agentActiveWithin45Min: true });
    await expect(mk().getAgentActivity({ brand: 'H W', phone: '+1555' })).resolves.toEqual({ activeWithin45Min: true });
    scope.done();
    gb().get('/api/messaging/activity').query(true).reply(200, {});
    await expect(mk().getAgentActivity({ brand: 'B', phone: '1' })).resolves.toEqual({ activeWithin45Min: false });
  });
});

describe('auth + errors', () => {
  it('every request sends the API key (nock reqheaders would 404 otherwise)', async () => {
    // Wrong key: no interceptor matches, so the call must fail.
    const bad = new HttpGuidedBoostClient({ baseUrl: BASE, apiKey: 'other' });
    gb().get('/api/messaging/agent-settings').query(true).reply(200, {});
    await expect(bad.getAgentMessagingSettings({ brand: 'B' })).rejects.toThrow();
  });
  it('5xx on every operation throws with .status and truncated body', async () => {
    const big = 'x'.repeat(5000);
    nock(BASE, { reqheaders: { 'X-Lead-API-Key': KEY } }).persist().post(/.*/).reply(500, big).get(/.*/).reply(500, big);
    const c = mk();
    const calls: Array<() => Promise<unknown>> = [
      () => c.identifyGuest({ brand: 'B', phone: '1', text: 't' }),
      () => c.recordInboundMessage({ brand: 'B', phone: '1', providerMessageId: 'w', status: 's' }),
      () => c.recordOutboundMessage({ brand: 'B', phone: '1', text: 't', status: 's' }),
      () => c.updateMessageStatus({ providerMessageId: 'w', status: 's' }),
      () => c.getAgentMessagingSettings({ brand: 'B' }),
      () => c.getAgentActivity({ brand: 'B', phone: '1' }),
    ];
    for (const fn of calls) {
      const err = (await fn().then(() => null, (e) => e)) as (Error & { status?: number }) | null;
      expect(err).toBeInstanceOf(Error);
      expect(err!.status).toBe(500);
      expect(err!.message).toContain('500');
      expect(err!.message.length).toBeLessThan(700);
    }
  });
  it('4xx also throws with status', async () => {
    gb().post('/api/messaging/status').reply(404, 'nope');
    const err = (await mk().updateMessageStatus({ providerMessageId: 'w', status: 's' }).catch((e) => e)) as { status?: number };
    expect(err.status).toBe(404);
  });
});

describe('constructor guard', () => {
  it('throws without baseUrl or apiKey', () => {
    expect(() => new HttpGuidedBoostClient({ apiKey: 'k' })).toThrow(/baseUrl and apiKey/);
    expect(() => new HttpGuidedBoostClient({ baseUrl: 'http://x', apiKey: '' })).toThrow(/baseUrl and apiKey/);
  });
});

describe('fake client additions', () => {
  it('getAgentActivity is deterministic and configurable', async () => {
    expect(await new FakeGuidedBoostClient().getAgentActivity({ brand: 'B', phone: '1' })).toEqual({ activeWithin45Min: false });
    expect(await new FakeGuidedBoostClient(undefined, true).getAgentActivity({ brand: 'B', phone: '1' })).toEqual({ activeWithin45Min: true });
  });
});
