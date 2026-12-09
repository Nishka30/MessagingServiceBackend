import { describe, it, expect } from 'vitest';
import { makeGbRecordOutbound, type GbRecordOutboundDeps } from '../../../src/outbox/handlers/gb-record-outbound.js';
import { FakeGuidedBoostClient } from '../../../src/guidedboost/fake-client.js';

const AGENT = '555';
const NISHKA = '9103421297';

function build(over: Partial<GbRecordOutboundDeps> = {}) {
  const gb = new FakeGuidedBoostClient();
  const deps = {
    gb,
    messages: {
      getById: async (id: string) => ({ id, conversationId: 'c1' }),
      setGbMessageId: async () => {},
    },
    conversations: {
      getById: async () => ({ gbConversationId: 'gb-conv-1', latestGbLeadId: undefined }),
    },
    agentChatId: AGENT,
    agentEmail: 'david@himalayanwonders.com',
    ...over,
  } as unknown as GbRecordOutboundDeps;
  return { gb, handler: makeGbRecordOutbound(deps) };
}

const job = (replyChatId?: string) =>
  ({
    payload: {
      messageId: 'm1',
      outboundKey: 'k1',
      providerMessageId: 'wamid.x',
      text: 'hi',
      status: 'sent',
      ...(replyChatId !== undefined ? { replyChatId } : {}),
    },
  }) as never;

describe('gb_record_outbound sender attribution', () => {
  it('attributes the primary agent email when the reply came from the agent chat', async () => {
    const { gb, handler } = build();
    await handler(job(AGENT));
    expect((gb.records.at(-1)!.req as { agentEmail?: string }).agentEmail).toBe(
      'david@himalayanwonders.com',
    );
  });

  it('omits the agent email for a reply from a non-primary authorized chat (never impersonates David)', async () => {
    const { gb, handler } = build();
    await handler(job(NISHKA));
    expect((gb.records.at(-1)!.req as { agentEmail?: string }).agentEmail).toBeUndefined();
  });

  it('attributes the primary agent when replyChatId is absent (back-compat / non-reply flows)', async () => {
    const { gb, handler } = build();
    await handler(job(undefined));
    expect((gb.records.at(-1)!.req as { agentEmail?: string }).agentEmail).toBe(
      'david@himalayanwonders.com',
    );
  });
});
