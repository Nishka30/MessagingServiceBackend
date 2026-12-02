import type {
  AgentSettings, GuidedBoostClient, IdentifyRequest, IdentifyResult,
  RecordInboundRequest, RecordOutboundRequest, RecordResult, StatusUpdateRequest,
} from './client.js';

export class NotWiredError extends Error {
  constructor(message = "TODO: wire to David's contract") {
    super(message);
    this.name = 'NotWiredError';
  }
}

export class GuidedBoostHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'GuidedBoostHttpError';
  }
}

export interface HttpGuidedBoostOpts { baseUrl?: string; apiKey?: string; agentId?: string }

// ---------------------------------------------------------------------------
// ASSUMED -- CONFIRM AGAINST GB CONTRACT.
// This is the ONLY place GB transport, paths, methods, JSON keys and mapping live.
// Non-2xx => throw (with `.status`); the outbox worker handles retry. No retry here.
// ---------------------------------------------------------------------------
const TIMEOUT_MS = 10_000;
const MAX_BODY_IN_ERROR = 500;

async function call(
  opts: HttpGuidedBoostOpts,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<unknown> {
  const base = (opts.baseUrl ?? '').replace(/\/+$/, '');
  const headers: Record<string, string> = {
    'X-Lead-API-Key': opts.apiKey ?? '',
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new GuidedBoostHttpError(
      res.status,
      `Guided Boost ${method} ${path} failed: ${res.status} ${text.slice(0, MAX_BODY_IN_ERROR)}`,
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
  return { gbMessageId: requireStr(o.messageId, 'messageId') };
}

const q = encodeURIComponent;

function makeWire(opts: HttpGuidedBoostOpts) {
  return {
    // assumed -- confirm against GB contract: POST /api/messaging/identify
    async identify(req: IdentifyRequest): Promise<IdentifyResult> {
      const raw = await call(opts, 'POST', '/api/messaging/identify', {
        brand: req.brand, phone: req.phone, text: req.text,
      });
      const o = isObj(raw) ? raw : {};
      const person = isObj(o.person) ? o.person : {};
      const lead = isObj(o.lead) ? o.lead : {};
      return {
        gbConversationId: requireStr(o.conversationId, 'conversationId'),
        gbPersonId: requireStr(person.id, 'person.id'),
        guestFirstName: str(person.firstName),
        gbLeadId: requireStr(lead.id, 'lead.id'),
        leadOwner: str(lead.owner),
        trip: str(o.trip),
        agentActiveWithin45Min:
          typeof o.agentActiveWithin45Min === 'boolean' ? o.agentActiveWithin45Min : undefined,
      };
    },

    // assumed -- confirm against GB contract: POST /api/messaging/messages (messageId = Meta id = dedup key)
    async recordInbound(req: RecordInboundRequest): Promise<RecordResult> {
      return parseRecordResult(await call(opts, 'POST', '/api/messaging/messages', {
        direction: 'inbound',
        brand: req.brand,
        phone: req.phone,
        conversationId: req.gbConversationId ?? null,
        messageId: req.providerMessageId,
        text: req.text ?? null,
        media: req.media ?? null,
        status: req.status,
      }));
    },

    // assumed -- confirm against GB contract: POST /api/messaging/messages
    async recordOutbound(req: RecordOutboundRequest): Promise<RecordResult> {
      const body: Record<string, unknown> = {
        direction: 'outbound',
        brand: req.brand,
        phone: req.phone,
        conversationId: req.gbConversationId ?? null,
        messageId: req.providerMessageId ?? null,
        text: req.text,
        status: req.status,
        failureReason: req.failureReason ?? null,
      };
      if (opts.agentId) body.agent = opts.agentId;
      return parseRecordResult(await call(opts, 'POST', '/api/messaging/messages', body));
    },

    // assumed -- confirm against GB contract: POST /api/messaging/status (repeats accepted server-side)
    async updateStatus(req: StatusUpdateRequest): Promise<void> {
      await call(opts, 'POST', '/api/messaging/status', {
        messageId: req.providerMessageId,
        status: req.status,
        gbMessageId: req.gbMessageId ?? null,
      });
    },

    // assumed -- confirm against GB contract: GET /api/messaging/agent-settings?brand=
    async agentSettings(req: { brand: string }): Promise<AgentSettings> {
      const raw = await call(opts, 'GET', `/api/messaging/agent-settings?brand=${q(req.brand)}`);
      return isObj(raw) ? (raw as AgentSettings) : {};
    },

    // assumed -- confirm against GB contract: GET /api/messaging/activity?brand=&phone=
    async agentActivity(req: { brand: string; phone: string }): Promise<{ activeWithin45Min: boolean }> {
      const raw = await call(opts, 'GET', `/api/messaging/activity?brand=${q(req.brand)}&phone=${q(req.phone)}`);
      const v = isObj(raw) ? raw.agentActiveWithin45Min : undefined;
      return { activeWithin45Min: typeof v === 'boolean' ? v : false };
    },
  };
}

export class HttpGuidedBoostClient implements GuidedBoostClient {
  private readonly wire: ReturnType<typeof makeWire>;

  constructor(readonly opts: HttpGuidedBoostOpts) {
    this.wire = makeWire(opts);
  }

  identifyGuest(req: IdentifyRequest): Promise<IdentifyResult> { return this.wire.identify(req); }
  recordInboundMessage(req: RecordInboundRequest): Promise<RecordResult> { return this.wire.recordInbound(req); }
  recordOutboundMessage(req: RecordOutboundRequest): Promise<RecordResult> { return this.wire.recordOutbound(req); }
  updateMessageStatus(req: StatusUpdateRequest): Promise<void> { return this.wire.updateStatus(req); }
  getAgentMessagingSettings(req: { brand: string }): Promise<AgentSettings> { return this.wire.agentSettings(req); }
  getAgentActivity(req: { brand: string; phone: string }): Promise<{ activeWithin45Min: boolean }> {
    return this.wire.agentActivity(req);
  }
}
