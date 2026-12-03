import type { Logger } from 'pino';
import type { GuidedBoostClient } from './client.js';

export interface AgentIdentity { agentEmail?: string; chatId?: string }

export interface AgentIdentityOpts {
  gb: GuidedBoostClient;
  brand: string;
  logger?: Logger;
  /** Minimum gap between GB lookups while nothing has been discovered (default 60s). */
  retryAfterMs?: number;
  now?: () => number;
}

/**
 * Lazily discovers the Phase-1 telegram agent (email + chat id) from Guided Boost and caches it.
 * Never throws: a failed or empty lookup yields undefined and is retried later (throttled).
 */
export class AgentIdentityResolver {
  private cached?: AgentIdentity;
  private inflight?: Promise<AgentIdentity | undefined>;
  private lastAttemptAt?: number;

  constructor(private readonly o: AgentIdentityOpts) {}

  async getAgentEmail(): Promise<string | undefined> {
    return (await this.load())?.agentEmail;
  }

  async getChatId(): Promise<string | undefined> {
    return (await this.load())?.chatId;
  }

  private load(): Promise<AgentIdentity | undefined> {
    if (this.cached) return Promise.resolve(this.cached);
    if (this.inflight) return this.inflight;
    const now = (this.o.now ?? Date.now)();
    if (this.lastAttemptAt !== undefined && now - this.lastAttemptAt < (this.o.retryAfterMs ?? 60_000)) {
      return Promise.resolve(undefined);
    }
    this.lastAttemptAt = now;
    this.inflight = this.fetch().finally(() => { this.inflight = undefined; });
    return this.inflight;
  }

  private async fetch(): Promise<AgentIdentity | undefined> {
    try {
      const s = await this.o.gb.getAgentMessagingSettings({ brand: this.o.brand });
      const id: AgentIdentity = { agentEmail: s.telegramAgentEmail, chatId: s.telegramChatId };
      if (id.agentEmail || id.chatId) this.cached = id;
      return id;
    } catch (err) {
      this.o.logger?.warn({ err: (err as Error).message }, 'agent identity discovery from Guided Boost failed');
      return undefined;
    }
  }
}

/**
 * Effective agent chat id. The local TELEGRAM_AGENT_CHAT_ID is authoritative (used verbatim, no GB call).
 * Only when unset and GB is in http mode do we try best-effort discovery, bounded by a timeout.
 * Never throws; undefined means the Telegram route stays fail-closed.
 */
export async function resolveEffectiveChatId(o: {
  configured?: string;
  gbMode: 'fake' | 'http';
  resolver: Pick<AgentIdentityResolver, 'getChatId'>;
  logger?: Logger;
  timeoutMs?: number;
}): Promise<string | undefined> {
  if (o.configured) return o.configured;
  if (o.gbMode !== 'http') return undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), o.timeoutMs ?? 5000);
    });
    const id = await Promise.race([o.resolver.getChatId(), timeout]);
    if (id) o.logger?.info('TELEGRAM_AGENT_CHAT_ID unset: using agent chat id discovered from Guided Boost');
    else o.logger?.warn('TELEGRAM_AGENT_CHAT_ID unset and none discovered: Telegram route is fail-closed');
    return id;
  } catch {
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
