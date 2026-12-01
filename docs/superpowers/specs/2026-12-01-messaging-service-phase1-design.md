# Messaging Service — Phase 1 Design

**Date:** 2026-12-01
**Status:** Draft for approval
**Author:** Senior backend engineer (with Claude)

---

## 1. Intent & the why

We are building a **standalone, headless Messaging Service**, completely separate
from the existing **Guided Boost CRM**. Its job is to be the integration seam
between messaging providers (Meta WhatsApp Cloud API, Telegram) and Guided Boost,
so that a guest messaging the Himalayan Wonders WhatsApp number reaches a human
agent and the whole exchange is recorded in Guided Boost.

**Why now:** The website WhatsApp icon cannot be called production-ready until a
guest's WhatsApp message flows end-to-end into Guided Boost and a single Telegram
agent can reply back to the guest. This service makes that icon real.

**Guided Boost owns** person/guest identity, lead matching, lead creation, lead
ownership, lead status, message persistence (its own contract), and agent info.
**We do not modify Guided Boost, add tables/columns to it, or reuse its caller
endpoints.** The Messaging Service has its own database, config, and secrets.

## 2. Goals / Non-goals / Anti-goals

**Goals (Phase 1, exactly two user-facing flows):**
- **Step A — Inbound WhatsApp → identify → record.** Guest → Himalayan Wonders
  WhatsApp → Meta Cloud API → Messaging Service → Guided Boost *identify* (brand,
  sender phone, full message text) → Messaging Service records the message via
  Guided Boost's message-recording contract.
- **Step B — Single-agent Telegram relay.** Every WhatsApp message is relayed to
  one Telegram agent chat with enough context and metadata to map the reply back.
  The agent's Telegram reply → Messaging Service → WhatsApp Business number →
  guest, and the outbound message is recorded in Guided Boost.

**Non-goals (explicitly deferred to later phases):**
- Multi-agent broadcast, claiming, first-agent-wins, agent eligibility.
- 409 / 423 handling, ownership changes, multiple-agent routing.
- Full media handling (download/transcode/re-upload of photos, voice, documents).

**Anti-goals (these make Phase 1 a failure even if it "works"):**
- A guest message silently lost because Guided Boost was briefly unavailable.
- A guest message silently dropped because it was a photo/voice/document.
- An agent Telegram reply silently routed to the **wrong** guest.
- Guided Boost implementation details or provider SDKs leaking across the codebase.
- Building enterprise infrastructure the phase doesn't need.

## 3. Constraints

- **Do not modify Guided Boost**; no new GB tables/columns; no reuse of caller
  endpoints. Integrate only via a clean client boundary.
- **Do not invent the Guided Boost HTTP contract.** The exact wire format is
  supplied separately by David. Until then, everything GB-specific lives behind an
  interface + adapter, with a fake implementation for local/dev/test.
- **Conversation identity = person + brand**, *not* lead. One person can have
  multiple leads within the same brand conversation context. Our mapping is keyed
  on (brand, person), and a conversation can reference many GB leads over time.
- **WhatsApp 24-hour window:** Meta only allows free-form outbound within 24h of
  the guest's last inbound message; outside it you need pre-approved templates.
  Phase 1 agent replies occur inside that window, so no templates are required yet,
  but the provider interface must leave room to add template sends.
- **Runtime:** TypeScript on Node 22 (only JS runtime present; strongest provider
  ecosystem). Postgres for persistence. Docker Compose for local; one portable
  image for deploy.

## 4. Approaches considered

Three forks were decided with the user; the rest follow from them.

### 4.1 Reliability / persistence (DECIDED: Postgres + transactional outbox)
- **Chosen — Postgres + in-process transactional outbox worker.** Inbound webhooks
  are persisted durably before we ack the provider; all external side-effects are
  enqueued in an `outbox` table in the same DB transaction as the state change; a
  background worker drains it with exponential backoff + jitter, moving exhausted
  jobs to a dead state and firing a Telegram alert. One infra dependency (Postgres),
  real migrations, idempotent. Production-ready without a broker.
- *Rejected — Postgres + Redis/BullMQ.* Adds a broker and a separate worker
  process; better at high scale and backpressure, but more than Phase 1 needs.
- *Rejected — SQLite + in-process outbox.* Lightest, but weak under concurrency
  and containerized/replicated deploys; not production-grade for this.

### 4.2 Runtime / framework (DECIDED: TypeScript + Node 22 + Fastify)
- **Chosen — Fastify.** First-class schema validation, fast, excellent TS support,
  `app.inject()` for integration tests without a live socket.
- *Rejected — Express.* Thinner on validation/typing; more glue to reach the same
  production posture.
- *Rejected — NestJS.* Heavier framework/DI ceremony than a focused Phase-1 service
  warrants.

### 4.3 Deployment (DECIDED: Docker Compose local + portable image)
- **Chosen** — Compose brings up service + Postgres for dev; the same multi-stage
  image deploys anywhere. *Rejected for now:* PaaS-specific wiring and bare-VM.

### 4.4 Supporting-library calls (engineer's calls, stated for the record)
- **Drizzle ORM + drizzle-kit** for schema, typed queries, and SQL migrations
  (SQL-first, light) over Prisma (heavier engine) / Knex (weaker typing).
- **zod** for env + request validation (shared with Fastify schema).
- **pino** for structured JSON logging with a per-event correlation id.
- **undici** (Node 22 built-in `fetch`) for outbound HTTP; **thin typed HTTP
  clients** for both Meta and Telegram rather than vendor SDKs, so provider code
  stays behind the interface and does not leak.
- **vitest** for unit/integration, **nock** to stub Meta/GB HTTP, Compose Postgres
  (or testcontainers) for DB-backed integration tests.

### 4.5 Telegram ambiguous-reply behavior (DECIDED: confirm-before-send)
When the agent sends a Telegram message **without** `reply_to_message`, we do **not**
send to a guest immediately. The bot replies with the most-recent conversation it
*would* use and asks the agent to confirm (reply to that prompt) or to reply to a
specific message. Nothing reaches a guest until confirmed. This satisfies "do not
silently route ambiguous messages" and prevents misfires to the wrong guest.

## 5. Domain model (the Messaging Service's own DB — never Guided Boost's)

Postgres tables (names indicative; finalized in the plan):

1. **`inbound_events`** — durability + idempotency for provider webhooks. One row
   per **contained message/status** (a Meta POST is fanned out), plus the raw POST
   retained for audit.
   `id, provider, provider_message_id (UNIQUE), kind (message|status), payload jsonb,
   raw_post jsonb, received_at, state (received|processing|processed|failed),
   attempts, last_error`.
   Written **before** we ack the provider; the UNIQUE per-message id drops duplicate
   webhook deliveries.

2. **`conversations`** — the person+brand conversation context.
   `id, brand, wa_phone, person_key (derived, e.g. brand+phone), gb_person_id?,
   gb_conversation_id?, latest_gb_lead_id?, last_inbound_at, created_at, updated_at`.
   Keyed by (brand, person). GB-supplied ids are filled in as identify resolves
   them; a conversation can point at many leads over time. `last_inbound_at` drives
   the WhatsApp 24-hour window check (§8.2a).

3. **`messages`** — one row per inbound/outbound message.
   `id, conversation_id, direction (inbound|outbound), provider,
   provider_message_id, text, media jsonb?, status
   (received|sent|delivered|read|failed), gb_message_id?, created_at,
   status_updated_at`.

4. **`telegram_relays`** — maps a relayed Telegram message back to a conversation.
   `id, telegram_chat_id, telegram_message_id (UNIQUE per chat), conversation_id,
   source_message_id, created_at`. Enables `reply_to_message` → conversation lookup.

5. **`outbox`** — durable queue for every external side-effect.
   `id, type (gb_identify | gb_record_inbound | gb_record_outbound |
   gb_update_status | wa_send | telegram_send | telegram_alert), payload jsonb,
   idempotency_key, state (pending|in_progress|succeeded|failed|dead), attempts,
   next_attempt_at, last_error, created_at, updated_at`. Worker selects due jobs
   `FOR UPDATE SKIP LOCKED`.

Migrations via drizzle-kit, versioned in the repo, run on deploy and in CI.

## 6. Provider interface (clean boundary)

```ts
interface InboundMessage {        // normalized, provider-agnostic
  provider: 'whatsapp' | 'telegram';
  providerMessageId: string;
  from: string;                   // e.g. E.164 phone for WhatsApp
  brand: string;
  text?: string;
  media?: MediaRef;               // preserved reference, not downloaded in P1
  timestamp: string;
  raw: unknown;
}
interface OutboundMessage { to: string; text: string; /* template? later */ }
interface MessagingProvider {
  verifyWebhook(req): VerificationResult;      // Meta GET challenge / signature
  parseInbound(body): InboundEvent[];          // messages + status updates
  send(msg: OutboundMessage): Promise<SendResult>;  // returns provider message id
}
```
- `WhatsAppCloudProvider` — Meta Cloud API: GET verification challenge, POST
  signature verification (`X-Hub-Signature-256` HMAC-SHA256 with app secret),
  inbound message + delivery/read/failure status parsing, outbound send returning
  provider message id.
- `TelegramProvider` — update parsing, `X-Telegram-Bot-Api-Secret-Token` check,
  send to the agent chat, `reply_to_message` extraction.

## 7. Guided Boost client interface (adapter boundary — not invented)

```ts
interface GuidedBoostClient {
  identifyGuest(in: IdentifyRequest): Promise<IdentifyResult>;   // brand, phone, text
  recordInboundMessage(in: RecordInboundRequest): Promise<RecordResult>;
  recordOutboundMessage(in: RecordOutboundRequest): Promise<RecordResult>;
  updateMessageStatus(in: StatusUpdateRequest): Promise<void>;
  getAgentMessagingSettings(in: AgentSettingsRequest): Promise<AgentSettings>;
}
```
- `HttpGuidedBoostClient` — the real adapter. Endpoint paths, auth, and
  request/response schemas are **stubbed behind a mapping layer** and clearly marked
  `TODO: wire to David's contract`. No endpoint behavior is invented.
- `FakeGuidedBoostClient` — deterministic in-memory implementation for local dev,
  unit, integration, and e2e tests. Selected by env (`GUIDED_BOOST_MODE=fake|http`).
- All GB calls carry an **idempotency key** so retries are safe (header/field name
  finalized when the contract arrives).

## 8. Flows

### 8.1 Inbound WhatsApp (Step A)
1. `POST /webhooks/whatsapp` → verify `X-Hub-Signature-256`.
2. Persist the raw POST to `inbound_events` for durability, then **fan it into one
   normalized event per contained message/status** (a single Meta POST can carry
   several), each keyed by its **per-message provider id** for idempotency/dedup.
   **Ack 200 immediately** so Meta doesn't retry.
3. For each inbound message, within one DB transaction: upsert `conversations` by
   (brand, sender phone), insert the `messages` row, and enqueue **decomposed**
   outbox jobs (one per external side-effect, matching the `outbox.type` enum).
   The relay is **independent of Guided Boost** (see §8.1a):
   - `relay_to_telegram` — enqueued immediately; does **not** depend on GB.
   - `gb_identify` → on success, chains `gb_record_inbound`; identify result
     (lead owner, trip) also triggers a Telegram **enrichment** update.
   - GB matching order is GB's own: session ref → phone → new lead.
4. **Status webhooks** (delivery/read/failed) update `messages.status` and enqueue
   `gb_update_status` to GB.

### 8.1a Relay decoupling (decided)
The Telegram relay fires as soon as the inbound message is stored, even while GB
identify/record is still retrying — the human agent is never blind to a guest while
GB is down. The initial relay shows lead owner/trip as **"pending"**; when
`gb_identify` later succeeds, an enrichment job edits/annotates the Telegram message
(or posts a short follow-up) with the resolved lead owner and trip. `gb_record_*`
keeps retrying on its own outbox track and does not gate the relay. The reply-mapping
`telegram_relays` row is written when the relay is sent, so an agent can reply the
instant they see the message regardless of GB state.

**Enrichment is strictly non-blocking (decided).** The `telegram_relays` conversation
mapping is written at relay time and is the source of truth for reply correlation;
enrichment never creates, mutates, or invalidates it. If the enrichment job fails
(GB identify never resolves, or the Telegram edit call errors), it retries/dead-letters
on its **own** outbox track and raises an alert, but the original relay message and
its mapping stay fully valid and usable for replies. A reply can be routed correctly
even if enrichment never succeeds — lead context simply remains "pending" on the card.

### 8.2 Telegram reply (Step B)
1. `POST /webhooks/telegram` → verify secret token.
2. Resolve target conversation:
   - **`reply_to_message` present** → look up `telegram_relays` → conversation.
   - **Absent (ambiguous)** → compute the **globally** most-recent-inbound
     conversation (valid in P1: one agent, one chat), and post a confirm prompt
     carrying the agent's pending text. A `telegram_relays` row is written for the
     **prompt message itself** (marked as a pending-confirmation, holding the draft
     text + proposed conversation) so the agent's reply-to-prompt resolves. **No
     guest send until confirmed.** No TTL on the prompt in P1.
3. On a resolved/confirmed target, **evaluate the WhatsApp 24-hour window** (§8.2a)
   before anything leaves the service:
   - **Window valid** → enqueue `wa_send` (free-form, outbound to WhatsApp Business
     number → guest), store the outbound `messages` row, enqueue `gb_record_outbound`
     to GB.
   - **Window expired and no approved template available** → **do not send to Meta.**
     Store the outbound `messages` row as `status = failed` (reason
     `window_expired_no_template`), enqueue `gb_record_outbound` with that blocked
     state (so GB still has the attempt), and post a Telegram notice to the agent:
     "⛔ Reply not sent — the 24-hour WhatsApp window for <guest> has expired and no
     approved template is available."

### 8.2a WhatsApp 24-hour window enforcement (decided)
Meta permits free-form outbound only within 24h of the guest's **last inbound**
message; outside it a pre-approved template is required. The window is computed from
the conversation's latest inbound message timestamp (tracked as
`conversations.last_inbound_at`, set on every inbound). The `wa_send` handler
re-checks the window at execution time (not just at enqueue), so a job that waited in
the outbox can't send into an expired window. Phase 1 has no approved templates, so
an expired window always yields the blocked path above — never a silent drop and
never a rejected Meta call we didn't anticipate. The provider interface leaves room
for template sends so a later phase can satisfy the window instead of blocking.

### 8.3 Relay-to-Telegram message content
Guest first name · trip/inquiry · guest phone · lead owner or "unassigned" · the
guest message · hidden/compact metadata (conversation id) sufficient to map the
reply back. Media messages: preserve the provider media reference, record the
message, and tell Telegram "📎 media received (type) — not yet downloaded".

### 8.4 Alerting hook
On outbox dead-letter, GB unavailable beyond threshold, or a send failure, post a
structured alert to the Telegram agent chat (the Phase-1 alerting channel).

## 9. HTTP endpoints exposed by the Messaging Service

| Method | Path | Purpose |
|---|---|---|
| GET | `/webhooks/whatsapp` | Meta verification challenge (`hub.*`) |
| POST | `/webhooks/whatsapp` | Inbound messages + delivery/read/failure status |
| POST | `/webhooks/telegram` | Telegram updates (agent replies); secret-token auth |
| GET | `/health` | Liveness (process up) |
| GET | `/ready` | Readiness (DB reachable, migrations applied) |

No Guided Boost caller endpoints are reused or extended.

## 10. Configuration & secrets (environment only)

`DATABASE_URL`, `PORT`, `NODE_ENV`, `LOG_LEVEL`;
`META_WHATSAPP_PHONE_NUMBER_ID`, `META_WHATSAPP_ACCESS_TOKEN`, `META_APP_SECRET`,
`META_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_BUSINESS_NUMBER`;
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_AGENT_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`;
`GUIDED_BOOST_MODE` (`fake|http`), `GUIDED_BOOST_BASE_URL`, `GUIDED_BOOST_API_KEY`;
`DEFAULT_BRAND` (`Himalayan Wonders`, multi-brand-ready);
`OUTBOX_MAX_ATTEMPTS`, `OUTBOX_BACKOFF_BASE_MS`, `OUTBOX_POLL_INTERVAL_MS`.
All validated at boot via zod; `.env.example` documents every key; no secret is
committed.

## 11. Reliability, security & operability

- **Durability:** raw inbound persisted before ack; dedup via unique provider id.
- **Idempotency:** unique provider ids; outbox idempotency keys; GB calls carry
  idempotency keys; stored provider message ids avoid double-sends.
- **Retry:** exponential backoff + jitter, capped attempts → dead + Telegram alert.
- **Webhook auth:** Meta signature verification + verify-token challenge; Telegram
  secret-token header.
- **Request validation:** zod schemas on every inbound route.
- **Structured logs:** pino JSON with a correlation id threaded from inbound event
  through outbox execution.
- **Health/readiness + graceful shutdown:** stop intake, drain in-flight, close DB.

## 12. Project structure (target)

```
src/
  config/            env load + zod validation
  http/              fastify app, plugins, webhooks/{whatsapp,telegram}, health
  providers/
    whatsapp/        WhatsAppCloudProvider, signature verify, types
    telegram/        TelegramProvider, update parse, secret verify
    provider.types.ts
  guidedboost/
    client.ts        GuidedBoostClient interface + DTOs
    http-client.ts   HttpGuidedBoostClient (TODO: wire to contract)
    fake-client.ts   FakeGuidedBoostClient (local/tests)
    index.ts         factory (fake|http)
  domain/            conversations (person+brand), messages, media
  usecases/          handle-inbound-whatsapp, relay-to-telegram,
                     handle-telegram-reply, handle-whatsapp-status
  outbox/            repo, worker, handlers/*, backoff
  db/                drizzle schema, client, migrations
  alerting/          telegram-alerter
  logging/           logger, request-context
  server.ts          bootstrap http + worker, graceful shutdown
test/                unit/ integration/ e2e/
docker/              Dockerfile, docker-compose.yml
.env.example  README.md  package.json  tsconfig.json  vitest.config.ts  drizzle.config.ts
```

## 13. Testing & verification strategy

- **Unit:** provider parsing/signature verification, outbox backoff, conversation
  mapping (person+brand), use-case orchestration with a fake GB + fake providers.
- **Integration:** Fastify `inject()` against real routes with a Compose Postgres;
  webhook auth, dedup/idempotency, outbox drain + retry + dead-letter, status flow.
- **End-to-end strategy:** scripted guest WhatsApp inbound (simulated Meta payload)
  → identify (fake GB) → record → Telegram relay (captured) → simulated agent reply
  → WhatsApp send (captured) → outbound recorded. Documented runbook for pointing at
  a real Meta sandbox + real GB once the contract lands.

## 14. What's left to the builder

- Final table column types/indexes and migration SQL.
- Exact backoff schedule constants and poll interval defaults.
- Telegram relay message formatting/wording and the confirm-prompt copy.
- The internal shape of the GB adapter's mapping layer (kept isolated so swapping in
  David's real schema touches one module).

## 15. Open items / blockers

**Blocks full production integration (not local build):**
1. **Guided Boost HTTP contract** — exact endpoints, auth scheme, and request/
   response schemas for: identify, record inbound, record outbound, update status,
   get agent messaging settings. Also: does identify return a conversation id keyed
   by person+brand? Does "agent messaging settings" return the Telegram agent chat
   id, or is that env-configured for Phase 1 (assumed env until told otherwise)? Is
   there an idempotency-key header/field?
2. **Meta WhatsApp credentials** and the brand↔phone-number mapping.
3. **Telegram** bot token + the single agent chat id for Phase 1.

**Assumptions made (builder's calls, flag if wrong):**
- Telegram agent chat id is env-configured in Phase 1 (GB "agent messaging
  settings" can override later).
- `DEFAULT_BRAND = Himalayan Wonders`; code is multi-brand-ready via the brand field.
- GB "record inbound/outbound" returns a message id we persist as `gb_message_id`.

**Builder-check resolutions (decided; §8.1a + §8.2 updated):**
- **Relay is decoupled from GB** — relay fires on inbound-stored; GB record retries
  independently; Telegram message enriched with lead owner/trip once identify lands.
- **Decomposed outbox jobs** — one job per external side-effect (matches the
  `outbox.type` enum), chained (`gb_identify` → `gb_record_inbound`), not one coarse
  job.
- **Per-message idempotency** — dedup on the per-message provider id, not a per-POST
  id; the POST is fanned into one `inbound_events` row per message.
- **Confirm-prompt mechanics** — a `telegram_relays` row is written for the prompt
  message (holding draft text + proposed conversation); "most recent" is global
  (single agent/chat in P1); no prompt TTL in P1.
```
