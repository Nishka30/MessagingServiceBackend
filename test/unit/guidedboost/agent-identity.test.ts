import { describe, it, expect, vi } from 'vitest';
import { AgentIdentityResolver, resolveEffectiveChatId } from '../../../src/guidedboost/agent-identity.js';
import type { GuidedBoostClient } from '../../../src/guidedboost/client.js';

const gbWith = (fn: () => Promise<unknown>) =>
  ({ getAgentMessagingSettings: vi.fn(fn) }) as unknown as GuidedBoostClient & {
    getAgentMessagingSettings: ReturnType<typeof vi.fn>;
  };

describe('AgentIdentityResolver', () => {
  it('discovers and caches (one GB call)', async () => {
    const gb = gbWith(async () => ({ telegramAgentEmail: 'd@x.test', telegramChatId: '42' }));
    const r = new AgentIdentityResolver({ gb, brand: 'B' });
    expect(await r.getAgentEmail()).toBe('d@x.test');
    expect(await r.getChatId()).toBe('42');
    expect(gb.getAgentMessagingSettings).toHaveBeenCalledTimes(1);
    expect(gb.getAgentMessagingSettings).toHaveBeenCalledWith({ brand: 'B' });
  });

  it('swallows GB failure, returns undefined, retries after the throttle window', async () => {
    let t = 0;
    let fail = true;
    const gb = gbWith(async () => {
      if (fail) throw new Error('down');
      return { telegramAgentEmail: 'd@x.test', telegramChatId: '42' };
    });
    const r = new AgentIdentityResolver({ gb, brand: 'B', retryAfterMs: 1000, now: () => t });
    expect(await r.getAgentEmail()).toBeUndefined();
    expect(await r.getChatId()).toBeUndefined();
    expect(gb.getAgentMessagingSettings).toHaveBeenCalledTimes(1); // throttled
    fail = false;
    t = 2000;
    expect(await r.getAgentEmail()).toBe('d@x.test');
  });

  it('empty settings -> undefined, no throw', async () => {
    const r = new AgentIdentityResolver({ gb: gbWith(async () => ({ agents: [] })), brand: 'B' });
    expect(await r.getAgentEmail()).toBeUndefined();
    expect(await r.getChatId()).toBeUndefined();
  });
});

describe('resolveEffectiveChatId', () => {
  const resolver = (v: () => Promise<string | undefined>) => ({ getChatId: vi.fn(v) });

  it('configured value is used verbatim without a GB call', async () => {
    const r = resolver(async () => 'discovered');
    expect(await resolveEffectiveChatId({ configured: '7', gbMode: 'http', resolver: r })).toBe('7');
    expect(r.getChatId).not.toHaveBeenCalled();
  });
  it('unset + http + discovered -> discovered', async () => {
    expect(await resolveEffectiveChatId({ gbMode: 'http', resolver: resolver(async () => '42') })).toBe('42');
  });
  it('unset + discovery fails/throws/hangs -> undefined (fail-closed), no crash', async () => {
    expect(await resolveEffectiveChatId({ gbMode: 'http', resolver: resolver(async () => undefined) })).toBeUndefined();
    expect(
      await resolveEffectiveChatId({ gbMode: 'http', resolver: resolver(async () => { throw new Error('x'); }) }),
    ).toBeUndefined();
    expect(
      await resolveEffectiveChatId({ gbMode: 'http', timeoutMs: 20, resolver: resolver(() => new Promise(() => {})) }),
    ).toBeUndefined();
  });
  it('unset + fake mode -> no discovery', async () => {
    const r = resolver(async () => '42');
    expect(await resolveEffectiveChatId({ gbMode: 'fake', resolver: r })).toBeUndefined();
    expect(r.getChatId).not.toHaveBeenCalled();
  });
});
