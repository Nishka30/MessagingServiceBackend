import type { MediaRef } from '../providers/provider.types.js';
import type {
  AgentSettings, GbAgent, GuidedBoostClient, IdentifyRequest, IdentifyResult,
  RecordInboundRequest, RecordOutboundRequest, RecordResult, StatusUpdateRequest,
} from './client.js';

export class GuidedBoostHttpError extends Error {
  constructor(
    readonly status: number | undefined,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'GuidedBoostHttpError';
  }
}

export interface HttpGuidedBoostOpts { baseUrl?: string; apiKey?: string; agentEmail?: string }

// ---------------------------------------------------------------------------
// This is the ONLY place GB transport, paths, methods, JSON keys and mapping live.
// Contract verified against the Guided Boost repo. Non-2xx => GuidedBoostHttpError
// (`.status`, `.retryable`); the outbox worker handles retry. No retry here.
// ---------------------------------------------------------------------------
const TIMEOUT_MS = 10_000;
const MAX_BODY_IN_ERROR = 500;

/** 5xx, 429, 408 retry; 404 retries only on message-status (message not recorded yet); other 4xx do not. */
function isRetryable(status: number, retry404: boolean): boolean {
  if (status >= 500 || status === 429 || status === 408) return true;
  return status === 404 && retry404;
}

async function call(
  opts: HttpGuidedBoostOpts,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  retry404 = false,
): Promise<unknown> {
  const base = (opts.baseUrl ?? '').replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'X-Lead-API-Key': opts.apiKey ?? '',
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  let text: string;
  try {
    res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await res.text();
  } catch (err) {
    // network / timeout / abort: no status, retryable. Message never includes headers.
    const reason = err instanceof Error ? err.name : 'error';
    throw new GuidedBoostHttpError(undefined, `Guided Boost ${method} ${path} transport failure (${reason})`, true);
  }
  if (!res.ok) {
    throw new GuidedBoostHttpError(
      res.status,
      `Guided Boost ${method} ${path} failed: ${res.status} ${text.slice(0, MAX_BODY_IN_ERROR)}`,
      isRetryable(res.status, retry404),
    );
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Guided Boost ${method} ${path}: invalid JSON in 2xx response`);
  }
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

function requireStr(v: unknown, what: string): string {
  const s = str(v);
  if (s === undefined) throw new Error(`Guided Boost malformed response: missing ${what}`);
  return s;
}

function parseRecordResult(raw: unknown): RecordResult {
  const o = isObj(raw) ? raw : {};
  return { gbMessageId: requireStr(o.message_id, 'message_id') };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mediaArray(m: MediaRef | undefined): Record<string, unknown>[] {
  if (!m) return [];
  return [{
    type: m.type,
    provider_media_id: m.id ?? null,
    mime_type: m.mimeType ?? null,
    filename: m.filename ?? null,
    caption: m.caption ?? null,
  }];
}

function messageBody(
  direction: 'inbound' | 'outbound',
  req: RecordInboundRequest | RecordOutboundRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    conversation_id: req.conversationId,
    channel: 'whatsapp',
    direction,
    provider_message_id: req.providerMessageId,
    text: req.text ?? null,
    media: mediaArray('media' in req ? req.media : undefined),
    status: req.status,
  };
  if (req.leadId && UUID_RE.test(req.leadId)) body.lead_id = req.leadId;
  if (req.sentAt) body.sent_at = req.sentAt;
  return body;
}

const PHASE1_BRAND_CODE = 'hw';

/** First enabled telegram agent; with several, prefer one serving HW / the given brand. */
function pickTelegramAgent(
  list: GbAgent[],
  brand: string | undefined,
  field: 'agent_email' | 'chat_id',
): GbAgent | undefined {
  const tg = list.filter((a) => isObj(a) && a.app === 'telegram' && a.enabled === true && str(a[field]));
  const wanted = new Set([PHASE1_BRAND_CODE, ...(brand ? [brand.toLowerCase()] : [])]);
  const serves = (a: GbAgent) =>
    Array.isArray(a.brands) && a.brands.some((b) => typeof b === 'string' && wanted.has(b.toLowerCase()));
  return tg.find(serves) ?? tg[0];
}

function makeWire(opts: HttpGuidedBoostOpts) {
  return {
    // POST /api/messaging/identify
    async identify(req: IdentifyRequest): Promise<IdentifyResult> {
      const body: Record<string, unknown> = { brand: req.brand, phone: req.phone, text: req.text };
      if (req.profile_name) body.profile_name = req.profile_name;
      const raw = await call(opts, 'POST', '/api/messaging/identify', body);
      const o = isObj(raw) ? raw : {};
      const guest = isObj(o.guest) ? o.guest : {};
      const lead = isObj(o.lead) ? o.lead : {};
      const owner = isObj(o.owner) ? o.owner : undefined;
      const trip = isObj(o.trip) ? o.trip : undefined;
      const agents = isObj(o.agents) ? o.agents : {};
      const m = o.matched_by;
      return {
        gbConversationId: requireStr(o.conversation_id, 'conversation_id'),
        gbPersonId: requireStr(o.person_id, 'person_id'),
        gbLeadId: requireStr(lead.lead_id, 'lead.lead_id'),
        matchedBy: m === 'reference' || m === 'phone' || m === 'new' ? m : undefined,
        guestFirstName: str(guest.first_name),
        leadOwner: owner ? (str(owner.name) ?? str(owner.email)) : undefined,
        trip: trip ? str(trip.name) : undefined,
        agentActiveWithin45Min: typeof agents.active === 'boolean' ? agents.active : undefined,
      };
    },

    // POST /api/messaging/messages (GB stores once per provider_message_id; created:false is success)
    async recordInbound(req: RecordInboundRequest): Promise<RecordResult> {
      return parseRecordResult(await call(opts, 'POST', '/api/messaging/messages', messageBody('inbound', req)));
    },

    async recordOutbound(req: RecordOutboundRequest): Promise<RecordResult> {
      const body = messageBody('outbound', req);
      const email = req.agentEmail ?? opts.agentEmail;
      if (email) body.agent_email = email;
      return parseRecordResult(await call(opts, 'POST', '/api/messaging/messages', body));
    },

    // POST /api/messaging/message-status; 404 = message not recorded yet => retryable
    async updateStatus(req: StatusUpdateRequest): Promise<void> {
      const body: Record<string, unknown> = {
        channel: 'whatsapp',
        provider_message_id: req.providerMessageId,
        status: req.status,
      };
      if (req.at) body.at = req.at;
      if (req.error) body.error = req.error;
      await call(opts, 'POST', '/api/messaging/message-status', body, true);
    },

    // GET /api/messaging/agents (no query params; read-only)
    async agentSettings(brand?: string): Promise<AgentSettings> {
      const raw = await call(opts, 'GET', '/api/messaging/agents');
      const list = isObj(raw) && Array.isArray(raw.agents) ? (raw.agents as GbAgent[]) : [];
      const email = str(pickTelegramAgent(list, brand, 'agent_email')?.agent_email);
      const chat = str(pickTelegramAgent(list, brand, 'chat_id')?.chat_id);
      return {
        agents: list,
        ...(email ? { telegramAgentEmail: email } : {}),
        ...(chat ? { telegramChatId: chat } : {}),
      };
    },

    // GET /api/messaging/activity (no query params)
    async agentActivity(): Promise<{ activeWithin45Min: boolean }> {
      const raw = await call(opts, 'GET', '/api/messaging/activity');
      const agents = isObj(raw) && isObj(raw.agents) ? raw.agents : {};
      return { activeWithin45Min: agents.active === true };
    },
  };
}

export class HttpGuidedBoostClient implements GuidedBoostClient {
  private readonly wire: ReturnType<typeof makeWire>;

  constructor(readonly opts: HttpGuidedBoostOpts) {
    if (!opts.baseUrl || !opts.apiKey) {
      throw new Error('HttpGuidedBoostClient requires baseUrl and apiKey');
    }
    this.wire = makeWire(opts);
  }

  identifyGuest(req: IdentifyRequest): Promise<IdentifyResult> { return this.wire.identify(req); }
  recordInboundMessage(req: RecordInboundRequest): Promise<RecordResult> { return this.wire.recordInbound(req); }
  recordOutboundMessage(req: RecordOutboundRequest): Promise<RecordResult> { return this.wire.recordOutbound(req); }
  updateMessageStatus(req: StatusUpdateRequest): Promise<void> { return this.wire.updateStatus(req); }
  getAgentMessagingSettings(req?: { brand?: string }): Promise<AgentSettings> { return this.wire.agentSettings(req?.brand); }
  getAgentActivity(_req?: { brand?: string; phone?: string }): Promise<{ activeWithin45Min: boolean }> {
    return this.wire.agentActivity();
  }
}
