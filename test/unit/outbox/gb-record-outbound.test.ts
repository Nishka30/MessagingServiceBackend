import { describe, it, expect, vi } from 'vitest';
import { makeGbRecordOutbound } from '../../../src/outbox/handlers/gb-record-outbound.js';

function setup(opts: { agentEmail?: string; resolve?: () => Promise<string | undefined> }) {
  const record = vi.fn(async (_req: unknown) => ({ gbMessageId: 'g1' }));
  const setGb = vi.fn(async (_id: string, _g: string) => {});
  const h = makeGbRecordOutbound({
    conversations: { getById: async () => ({ gbConversationId: 'c1', latestGbLeadId: null }) } as never,
    messages: { getById: async () => ({ conversationId: 'x' }), setGbMessageId: setGb } as never,
    gb: { recordOutboundMessage: record } as never,
    agentEmail: opts.agentEmail,
    resolveAgentEmail: opts.resolve,
  });
  const run = () => h({ payload: { messageId: 'm', outboundKey: 'k', text: 't', status: 'sent' } } as never);
  const sentEmail = () => (record.mock.calls[0]![0] as { agentEmail?: string }).agentEmail;
  return { run, setGb, sentEmail };
}

describe('gb_record_outbound agent_email precedence', () => {
  it('override wins over discovery (discovery not consulted)', async () => {
    const resolve = vi.fn(async () => 'disc@x.test');
    const s = setup({ agentEmail: 'ovr@x.test', resolve });
    await s.run();
    expect(s.sentEmail()).toBe('ovr@x.test');
    expect(resolve).not.toHaveBeenCalled();
  });
  it('uses discovered when no override', async () => {
    const s = setup({ resolve: async () => 'disc@x.test' });
    await s.run();
    expect(s.sentEmail()).toBe('disc@x.test');
  });
  it('omits when none available, and still succeeds', async () => {
    const s = setup({ resolve: async () => undefined });
    await s.run();
    expect(s.sentEmail()).toBeUndefined();
    expect(s.setGb).toHaveBeenCalledWith('m', 'g1');
  });
  it('a throwing resolver does not fail the record', async () => {
    const s = setup({ resolve: async () => { throw new Error('boom'); } });
    await s.run();
    expect(s.sentEmail()).toBeUndefined();
    expect(s.setGb).toHaveBeenCalled();
  });
});
