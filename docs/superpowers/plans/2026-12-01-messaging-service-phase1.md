# Messaging Service Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone, headless Messaging Service that relays guest WhatsApp messages to a single Telegram agent and back, recording the exchange in Guided Boost through a swappable adapter.

**Architecture:** One TypeScript/Node 22 modular monolith: Fastify HTTP layer for provider webhooks + health, Postgres (Drizzle) for durable state, and an in-process transactional-outbox worker that drives every external side-effect (Guided Boost calls, WhatsApp/Telegram sends, alerts) with backoff → dead-letter → Telegram alert. WhatsApp and Telegram sit behind a `MessagingProvider` interface; Guided Boost sits behind a `GuidedBoostClient` interface with a real HTTP adapter and a fake.

**Tech Stack:** TypeScript (ESM), Node 22, Fastify, Postgres, Drizzle ORM + drizzle-kit, zod, pino, undici (built-in fetch), vitest, nock, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-01-messaging-service-phase1-design.md`

## Global Constraints

- TypeScript on Node 22, ESM modules. No vendor SDKs for Meta or Telegram — thin typed HTTP clients only, kept behind `MessagingProvider`.
- **Do not modify Guided Boost; do not invent its HTTP endpoints or payloads.** All GB access is behind `GuidedBoostClient`; `HttpGuidedBoostClient` is a stub marked `TODO: wire to David's contract`; `FakeGuidedBoostClient` backs all local/dev/test runs. Mode via `GUIDED_BOOST_MODE=fake|http`.
- Conversation identity is **(brand, person)**, never keyed solely to a lead. A conversation may reference many GB leads over time.
- Every inbound webhook is persisted **before** the provider is acked. Dedup/idempotency is on the **per-message provider id** (a single Meta POST is fanned into one `inbound_events` row per contained message/status).
- Every external side-effect goes through the `outbox` (idempotency key, exponential backoff + jitter, capped attempts → `dead` + Telegram alert).
- WhatsApp free-form outbound is allowed **only within 24h** of the conversation's `last_inbound_at`. Expired + no approved template → store outbound as `status=failed` reason `window_expired_no_template`, record the blocked attempt to GB, and notify the agent. Never a silent drop; never an unanticipated Meta call.
- All secrets via environment, zod-validated at boot; nothing secret committed. `DEFAULT_BRAND=Himalayan Wonders` (code multi-brand-ready).
- DRY. YAGNI (no Phase-2 features: multi-agent, claiming, 409/423, ownership, templates-send). TDD. Commit after each task.

## Review Focus

Inputs/failure modes the spec implies that each need a test in the owning task:

1. **Duplicate webhook delivery** — Meta re-sends the same message id; must not double-relay or double-record. → Task 5 (dedup), Task 8 (outbox idempotency).
2. **Multi-message single POST** — one webhook carries several messages; each is handled exactly once and one failure doesn't drop its siblings. → Task 5.
3. **Guided Boost down for hours** — relay still reaches the agent; inbound never lost; GB jobs retry, never drop. → Task 8 (retry/dead-letter), Task 9 (relay decoupled).
4. **Agent reply after the 24h window expired** — blocked with `window_expired_no_template`, agent notified, nothing sent to Meta. → Task 11.
5. **Ambiguous Telegram reply (no `reply_to`)** — never auto-sends to the wrong guest; confirm-before-send required. → Task 10.
6. **Enrichment failure** — if GB identify/enrichment never succeeds, the original relay message and `telegram_relays` mapping stay valid for replies. → Task 9.
7. **Forged webhook / media-only inbound** — bad Meta signature or Telegram secret rejected; a photo/voice/doc message is recorded + surfaced, never dropped. → Task 4/6 (auth), Task 9 (media).

---

## File Structure

```
src/
  config/env.ts                 zod env schema + loader
  logging/logger.ts             pino instance
  logging/request-context.ts    correlation id helper
  http/app.ts                   fastify factory + plugins
  http/health.ts                GET /health, GET /ready
  http/webhooks/whatsapp.ts     GET challenge + POST inbound/status
  http/webhooks/telegram.ts     POST updates
  providers/provider.types.ts   MessagingProvider, Inbound/Outbound types
  providers/whatsapp/*          WhatsAppCloudProvider, signature, parse, send
  providers/telegram/*          TelegramProvider, parse, secret, send, edit
  guidedboost/client.ts         GuidedBoostClient interface + DTOs
  guidedboost/http-client.ts    HttpGuidedBoostClient (stub)
  guidedboost/fake-client.ts    FakeGuidedBoostClient
  guidedboost/index.ts          factory by GUIDED_BOOST_MODE
  domain/person.ts              personKey, phone normalization
  domain/media.ts               media descriptor
  db/schema.ts                  drizzle tables
  db/client.ts                  pool + db handle
  db/migrate.ts                 apply migrations
  outbox/repo.ts                enqueue/claim/complete/fail
  outbox/backoff.ts             next-attempt schedule
  outbox/worker.ts              poll loop + dispatch + dead-letter
  outbox/handlers/*.ts          one handler per outbox.type
  usecases/process-inbound-whatsapp.ts
  usecases/handle-telegram-reply.ts
  usecases/handle-whatsapp-status.ts
  alerting/telegram-alerter.ts
  server.ts                     bootstrap http + worker + graceful shutdown
test/ unit/ integration/ e2e/
drizzle/                        generated migrations
docker/Dockerfile  docker-compose.yml  .env.example  README.md
```

---

### Task 1: Project bootstrap, config, logging, liveness

**Objective:** A runnable Fastify service that validates its environment at boot, logs structured JSON, and answers `GET /health`.

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `.env.example`
- Create: `src/config/env.ts`, `src/logging/logger.ts`, `src/http/app.ts`, `src/http/health.ts`, `src/server.ts`
- Test: `test/unit/config/env.test.ts`, `test/integration/health.test.ts`

**Interfaces:**
- Produces: `loadConfig(env: NodeJS.ProcessEnv): AppConfig` (throws on invalid); `AppConfig` (typed env); `buildApp(deps): FastifyInstance`; `logger` (pino).

- [ ] **Step 1: Write failing tests.** `env.test.ts`: `loadConfig({})` throws listing missing required keys; a complete fixture returns typed values with defaults (`DEFAULT_BRAND==='Himalayan Wonders'`, `GUIDED_BOOST_MODE` default `'fake'`). `health.test.ts`: `app.inject GET /health` → 200 `{status:'ok'}`.
- [ ] **Step 2: Run, verify fail** (`npx vitest run` → modules not defined).
- [ ] **Step 3:** Init `package.json` (ESM `"type":"module"`, scripts `dev/build/test/lint`), `tsconfig.json` (NodeNext, strict), vitest config. Implement `loadConfig` with a zod schema covering every key in spec §10; `logger` (pino, level from `LOG_LEVEL`); `buildApp()` registering `health` routes; `server.ts` bootstraps and listens on `PORT`.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `chore: bootstrap messaging service skeleton`.

**Tests:** as above. **Acceptance:** `npm run dev` boots; missing env fails fast with a clear message; `/health` returns 200; logs are JSON. **Dependencies:** none.

---

### Task 2: Postgres schema, migrations, db client, outbox repo, readiness

**Objective:** All tables exist via migration; a DB client; the outbox enqueue/claim repo; `GET /ready` reflects DB health.

**Files:**
- Create: `docker-compose.yml` (postgres only for now), `drizzle.config.ts`, `src/db/schema.ts`, `src/db/client.ts`, `src/db/migrate.ts`, `src/outbox/repo.ts`
- Modify: `src/http/health.ts` (add `/ready`), `src/config/env.ts` (DATABASE_URL already present)
- Test: `test/integration/db/schema.test.ts`, `test/integration/db/outbox-repo.test.ts`, `test/integration/ready.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `logger` (Task 1).
- Produces: Drizzle tables per spec §5 (`inboundEvents`, `conversations`, `messages`, `telegramRelays`, `outbox`) with `inbound_events.provider_message_id` UNIQUE, `telegram_relays (telegram_chat_id, telegram_message_id)` UNIQUE, `conversations (brand, person_key)` UNIQUE, `conversations.last_inbound_at`; `getDb(): Db`; `OutboxRepo.enqueue(job)`, `.claimDue(limit)` (`FOR UPDATE SKIP LOCKED`), `.markSucceeded/markFailed(id, nextAttemptAt|dead)`; `OutboxType` union per spec §5.

- [ ] **Step 1: Write failing tests.** schema: migrating a fresh DB then inserting two `inbound_events` with the same `provider_message_id` → unique violation; inserting two `conversations` with same `(brand, person_key)` → violation. outbox-repo: `enqueue` then `claimDue(10)` returns it with state `in_progress`; a second concurrent `claimDue` returns none (locked); `markFailed` sets `next_attempt_at` in the future and increments `attempts`. ready: `/ready` → 200 when DB reachable, 503 when pool is closed.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Define `schema.ts` (types/indexes per §5). `drizzle.config.ts` + `npx drizzle-kit generate` into `drizzle/`. `migrate.ts` applies on boot/CI. `client.ts` pg pool + drizzle handle. `repo.ts` implements enqueue/claim/complete/fail with `SKIP LOCKED`. `/ready` pings DB.
- [ ] **Step 4: Run, verify pass** (integration tests use the Compose Postgres; document `DATABASE_URL`).
- [ ] **Step 5: Commit** `feat: postgres schema, migrations, outbox repo, readiness`.

**Acceptance:** `drizzle-kit migrate` creates all tables + constraints; outbox claim is concurrency-safe; `/ready` reflects DB state. **Dependencies:** Task 1.

---

### Task 3: Domain model + provider & Guided Boost contracts

**Objective:** The shared types every later task consumes, plus the two pure domain helpers that carry tests.

**Files:**
- Create: `src/providers/provider.types.ts`, `src/domain/person.ts`, `src/domain/media.ts`, `src/guidedboost/client.ts`
- Test: `test/unit/domain/person.test.ts`, `test/unit/domain/media.test.ts`

**Interfaces:**
- Produces: `InboundMessage`, `InboundStatus`, `InboundEvent` (message|status), `MediaRef`, `OutboundMessage`, `SendResult {providerMessageId}`, `VerificationResult`, `MessagingProvider` (spec §6); `GuidedBoostClient` + DTOs `IdentifyRequest/Result`, `RecordInboundRequest`, `RecordOutboundRequest`, `StatusUpdateRequest`, `AgentSettings` (spec §7, fields marked provisional/adapter-owned); `personKey(brand, e164Phone): string`; `normalizePhone(raw): string`; `describeMedia(ref: MediaRef): string`.

- [ ] **Step 1: Write failing tests.** person: `normalizePhone('+1 (415) 555-0100')==='14155550100'`; `personKey('Himalayan Wonders','+14155550100')` is stable and case/space-insensitive on brand. media: `describeMedia({type:'image'})` returns `'📎 media received (image) — not yet downloaded'`.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement the type modules (interfaces only) and the two helpers. `GuidedBoostClient` DTOs use provisional field names, each annotated `// adapter-owned: finalize against David's contract`.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: domain model and provider/GB contracts`.

**Acceptance:** types compile and are importable; `personKey`/`describeMedia` match spec copy exactly. **Dependencies:** Task 1.

---

### Task 4: WhatsApp Cloud provider (verify, parse, send)

**Objective:** `WhatsAppCloudProvider` implementing challenge verification, signature verification, inbound parsing (multi-message + status + media), and free-form send.

**Files:**
- Create: `src/providers/whatsapp/provider.ts`, `src/providers/whatsapp/signature.ts`, `src/providers/whatsapp/parse.ts`, `src/providers/whatsapp/types.ts`
- Test: `test/unit/providers/whatsapp/{signature,parse,send,verify}.test.ts`

**Interfaces:**
- Consumes: provider types (Task 3), `AppConfig`.
- Produces: `WhatsAppCloudProvider implements MessagingProvider`; `verifyChallenge(query): string|null`; `verifySignature(rawBody: Buffer, header: string, appSecret): boolean`; `parseInbound(body): InboundEvent[]`; `send(msg: OutboundMessage): Promise<SendResult>`.

- [ ] **Step 1: Write failing tests.** verify: challenge returns `hub.challenge` when `hub.verify_token===META_WEBHOOK_VERIFY_TOKEN` and `hub.mode==='subscribe'`, else `null`. signature: a body signed with a known secret validates; a tampered body/sig fails (constant-time compare). parse: a single text message → one `InboundEvent` (kind message, `from`, `text`, `providerMessageId`); a POST with two messages → two events; a status change payload → status event with `delivered|read|failed`; an image message → event with `MediaRef` and no text. send: posts to the Graph messages endpoint with the correct JSON and returns the provider message id (nock-mocked).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement signature (HMAC-SHA256 over the raw body, `sha256=` prefix, `crypto.timingSafeEqual`), parse (walk `entry[].changes[].value.messages|statuses`), send (undici fetch to `https://graph.facebook.com/<ver>/<PHONE_NUMBER_ID>/messages` with bearer token).
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: whatsapp cloud provider`.

**Acceptance:** forged signatures rejected; multi-message + media + status all parse; send returns a provider id. **Dependencies:** Task 3.

---

### Task 5: WhatsApp inbound webhook + durable persistence

**Objective:** `GET/POST /webhooks/whatsapp` that verifies, persists every contained message/status to `inbound_events` (fan-out + dedup), acks 200 fast, and enqueues one processing job per new message.

**Files:**
- Create: `src/http/webhooks/whatsapp.ts`, `src/db/inbound-events.repo.ts`
- Modify: `src/http/app.ts` (register route, raw-body capture for signature)
- Test: `test/integration/webhooks/whatsapp-inbound.test.ts`

**Interfaces:**
- Consumes: `WhatsAppCloudProvider`, `OutboxRepo`, `getDb`, inbound-events repo.
- Produces: `InboundEventsRepo.insertIfNew(event): {inserted: boolean, id}` (ON CONFLICT DO NOTHING on `provider_message_id`).

- [ ] **Step 1: Write failing tests.** GET challenge → 200 echoes challenge. POST with bad signature → 401, nothing persisted. POST valid single message → 200, one `inbound_events` row, one `process_inbound_whatsapp` outbox job. POST the **same** message id twice → still exactly one row and one job (dedup). POST with two messages → two rows, two jobs. POST carrying only a status → status row, `handle_whatsapp_status` job, no process-inbound job.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Capture raw body for signature; verify; for each parsed event `insertIfNew`; only on `inserted` enqueue (`process_inbound_whatsapp` for messages, `handle_whatsapp_status` for statuses); ack 200 regardless (after persistence) so Meta won't retry. A per-message failure must not abort siblings (persist/enqueue per event, catch-and-log).
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: durable whatsapp inbound webhook`.

**Acceptance:** Review Focus #1, #2, #7(auth) covered; inbound persisted before ack; dedup holds. **Dependencies:** Task 2, Task 4.

---

### Task 6: Telegram provider (parse, secret, send, edit)

**Objective:** `TelegramProvider` for update parsing, secret-token verification, sending to the agent chat, and editing a prior message (for enrichment).

**Files:**
- Create: `src/providers/telegram/provider.ts`, `src/providers/telegram/parse.ts`, `src/providers/telegram/types.ts`
- Test: `test/unit/providers/telegram/{parse,send,secret}.test.ts`

**Interfaces:**
- Consumes: `AppConfig`.
- Produces: `TelegramProvider` with `verifySecret(header): boolean`; `parseUpdate(body): TelegramInbound` (`chatId`, `messageId`, `text`, `replyToMessageId?`); `send(chatId, text): Promise<{messageId}>`; `editMessage(chatId, messageId, text): Promise<void>`.

- [ ] **Step 1: Write failing tests.** secret: matches `TELEGRAM_WEBHOOK_SECRET` → true else false. parse: a plain message → fields; a message with `reply_to_message` → `replyToMessageId` set. send/edit: POST `sendMessage`/`editMessageText` with correct payload, return message id (nock).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement against `https://api.telegram.org/bot<token>/<method>`.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: telegram provider`.

**Acceptance:** secret enforced; reply-to extracted; send/edit return ids. **Dependencies:** Task 3.

---

### Task 7: Guided Boost adapter — interface impls (fake + stub + factory)

**Objective:** A working `FakeGuidedBoostClient`, a clearly-stubbed `HttpGuidedBoostClient`, and an env-driven factory — so the whole pipeline runs without David's contract.

**Files:**
- Create: `src/guidedboost/fake-client.ts`, `src/guidedboost/http-client.ts`, `src/guidedboost/index.ts`
- Test: `test/unit/guidedboost/fake-client.test.ts`, `test/unit/guidedboost/factory.test.ts`

**Interfaces:**
- Consumes: `GuidedBoostClient` + DTOs (Task 3), `AppConfig`.
- Produces: `createGuidedBoostClient(config): GuidedBoostClient` (`fake|http`); `FakeGuidedBoostClient` (deterministic in-memory: identify resolves a stable `gbPersonId`/`gbConversationId` per (brand, phone), records return incrementing `gbMessageId`, honors idempotency keys by returning the prior result).

- [ ] **Step 1: Write failing tests.** fake: `identifyGuest` twice for same (brand, phone) → same ids; `recordInbound` with the same idempotency key twice → one logical record, same `gbMessageId`; `getAgentMessagingSettings` returns a Phase-1 shape. factory: `mode:'fake'` → fake; `mode:'http'` → `HttpGuidedBoostClient` instance (which throws `NotWiredError` when called).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement fake; implement http-client methods that throw `NotWiredError('TODO: wire to David\'s contract')`, with the request-mapping layer isolated in one place; implement factory.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: guided boost adapter (fake + stub + factory)`.

**Acceptance:** pipeline can run end-to-end on the fake; http client is a single isolated wiring point; no GB endpoint invented. **Dependencies:** Task 3.

---

### Task 8: Outbox worker — backoff, retry, dead-letter, alerting

**Objective:** The polling worker that claims due jobs, dispatches to handlers by type, applies exponential backoff on failure, dead-letters after `OUTBOX_MAX_ATTEMPTS`, and fires a Telegram alert on dead-letter.

**Files:**
- Create: `src/outbox/backoff.ts`, `src/outbox/worker.ts`, `src/outbox/registry.ts`, `src/alerting/telegram-alerter.ts`
- Modify: `src/server.ts` (start/stop worker)
- Test: `test/unit/outbox/backoff.test.ts`, `test/integration/outbox/worker.test.ts`

**Interfaces:**
- Consumes: `OutboxRepo`, `TelegramProvider`, `AppConfig`, `logger`.
- Produces: `nextAttemptAt(attempts, baseMs): Date` (exponential + jitter); `OutboxWorker.start()/stop()`; `HandlerRegistry.register(type, handler)`; `handler(job): Promise<void>` contract (throw → retry; return → success); `TelegramAlerter.alert(text)`.

- [ ] **Step 1: Write failing tests.** backoff: delay grows with attempts and stays within a jittered bound. worker: a handler that throws once then succeeds → job ends `succeeded` after a retry; a handler that always throws → job reaches `dead` at `OUTBOX_MAX_ATTEMPTS` and `TelegramAlerter.alert` is called once; an unknown type → dead-lettered with a clear error; `stop()` drains in-flight and halts polling.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement poll loop (interval `OUTBOX_POLL_INTERVAL_MS`, `claimDue`, dispatch, mark), backoff, registry, alerter (uses `TelegramProvider.send` to `TELEGRAM_AGENT_CHAT_ID`). Handlers registered in later tasks.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: outbox worker with backoff and dead-letter alerting`.

**Acceptance:** Review Focus #3 (retry/dead-letter) covered; idempotent claim; alert on exhaustion. **Dependencies:** Task 2, Task 6.

---

### Task 9: Inbound pipeline handlers + relay + non-blocking enrichment

**Objective:** The `process_inbound_whatsapp` handler (upsert conversation by (brand, person), set `last_inbound_at`, insert message, enqueue relay + identify) and the handlers for `relay_to_telegram`, `gb_identify`→`gb_record_inbound`, and the non-blocking `telegram_enrich`.

**Files:**
- Create: `src/usecases/process-inbound-whatsapp.ts`, `src/outbox/handlers/{relay-to-telegram,gb-identify,gb-record-inbound,telegram-enrich}.ts`, `src/db/conversations.repo.ts`, `src/db/messages.repo.ts`, `src/db/telegram-relays.repo.ts`
- Modify: `src/outbox/registry.ts` (register these types)
- Test: `test/integration/pipeline/inbound.test.ts`, `test/integration/pipeline/relay-decoupling.test.ts`, `test/integration/pipeline/enrichment-nonblocking.test.ts`

**Interfaces:**
- Consumes: repos, providers, `GuidedBoostClient`, `OutboxRepo`.
- Produces: `ConversationsRepo.upsertByPerson(brand, phone, lastInboundAt)`; `MessagesRepo.insertInbound(...)`; `TelegramRelaysRepo.insert(chatId, messageId, conversationId, sourceMessageId, kind)`; relay message formatter per spec §8.3.

- [ ] **Step 1: Write failing tests.** inbound: processing a stored message upserts one conversation, inserts the message, enqueues `relay_to_telegram` and `gb_identify`. relay content includes guest first name, trip/inquiry (or "pending"), phone, lead owner or "unassigned", the guest text; media-only message relays `describeMedia(...)` and is recorded. relay-decoupling: with the fake GB forced to fail identify, `relay_to_telegram` still succeeds and a `telegram_relays` row is written (Review Focus #3, #6). enrichment-nonblocking: `telegram_enrich` failing leaves the relay message + mapping intact and reply-routable; enrichment retries on its own track (Review Focus #6). gb chain: `gb_identify` success enqueues `gb_record_inbound` and `telegram_enrich`.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement handlers. Relay does **not** depend on GB. `gb_identify` resolves person/lead/agent then chains record + enrich. Enrichment edits the Telegram message with lead owner/trip; failure never mutates the mapping. All GB calls pass an idempotency key derived from the message id.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: inbound pipeline, relay, non-blocking enrichment`.

**Acceptance:** Review Focus #3, #6, media covered; conversation keyed by (brand, person); relay carries reply metadata. **Dependencies:** Task 5, Task 7, Task 8.

---

### Task 10: Telegram reply correlation + confirm-before-send

**Objective:** `POST /webhooks/telegram` → resolve the target conversation via `reply_to_message`, or, when absent, run confirm-before-send against the globally most-recent conversation; never auto-send on ambiguity.

**Files:**
- Create: `src/http/webhooks/telegram.ts`, `src/usecases/handle-telegram-reply.ts`
- Modify: `src/http/app.ts`
- Test: `test/integration/webhooks/telegram-reply.test.ts`

**Interfaces:**
- Consumes: `TelegramProvider`, `TelegramRelaysRepo`, `ConversationsRepo`, `OutboxRepo`.
- Produces: resolution that yields either a `conversationId` (→ enqueue outbound) or a posted confirm prompt with its own pending `telegram_relays` row holding the draft text + proposed conversation.

- [ ] **Step 1: Write failing tests.** bad secret → 401. reply-to a known relay → resolves that conversation and enqueues outbound. no reply-to → **no outbound enqueued**; a confirm prompt is sent naming the proposed guest, and a pending mapping row is written (Review Focus #5). replying to that confirm prompt → outbound enqueued to the proposed conversation. no conversations exist → a "nothing to reply to" notice, no send.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement resolution + confirm flow (global most-recent-inbound in P1, no TTL); on resolve/confirm enqueue `wa_send_outbound`.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: telegram reply correlation with confirm-before-send`.

**Acceptance:** Review Focus #5 covered; ambiguous replies never reach a guest unconfirmed. **Dependencies:** Task 6, Task 9.

---

### Task 11: WhatsApp outbound + 24-hour window enforcement

**Objective:** The `wa_send_outbound` handler that enforces the 24h window at execution time, sends free-form when valid, and on an expired-window-no-template case blocks the send, records the blocked state, and notifies the agent.

**Files:**
- Create: `src/outbox/handlers/wa-send-outbound.ts`, `src/domain/window.ts`
- Modify: `src/outbox/registry.ts`, `src/db/messages.repo.ts` (insertOutbound + markFailed)
- Test: `test/unit/domain/window.test.ts`, `test/integration/pipeline/outbound-window.test.ts`

**Interfaces:**
- Consumes: `ConversationsRepo` (`last_inbound_at`), `WhatsAppCloudProvider`, `MessagesRepo`, `GuidedBoostClient`, `TelegramAlerter`.
- Produces: `isWindowValid(lastInboundAt, now, hours=24): boolean`.

- [ ] **Step 1: Write failing tests.** window: valid at 23h59m, invalid at 24h01m. outbound valid-window: sends via WhatsApp, stores outbound `messages` (`status` progresses from `sent`), enqueues `gb_record_outbound`. outbound expired-window: **no Meta send**; outbound row stored `status='failed'` reason `'window_expired_no_template'`; `gb_record_outbound` enqueued carrying the blocked state; agent receives the exact notice `⛔ Reply not sent — the 24-hour WhatsApp window for <guest> has expired and no approved template is available.` (Review Focus #4).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement handler re-checking the window at execution; branch per spec §8.2/§8.2a.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: whatsapp outbound with 24h window enforcement`.

**Acceptance:** Review Focus #4 covered; no silent drop; no unanticipated Meta call. **Dependencies:** Task 9, Task 10.

---

### Task 12: WhatsApp status webhooks → message status + GB status update

**Objective:** The `handle_whatsapp_status` handler that maps delivery/read/failure statuses to `messages.status` and enqueues `gb_update_status`.

**Files:**
- Create: `src/usecases/handle-whatsapp-status.ts`, `src/outbox/handlers/gb-update-status.ts`
- Modify: `src/outbox/registry.ts`, `src/db/messages.repo.ts` (updateStatusByProviderId)
- Test: `test/integration/pipeline/status.test.ts`

**Interfaces:**
- Consumes: `MessagesRepo`, `GuidedBoostClient`, `OutboxRepo`.
- Produces: status mapping (`sent|delivered|read|failed`) keyed by provider message id.

- [ ] **Step 1: Write failing tests.** a `delivered` status updates the matching outbound message to `delivered` and enqueues `gb_update_status`; a `failed` status sets `failed`; a status for an unknown provider id is logged and acked without error (no crash).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement handler + GB status job.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: whatsapp status propagation to GB`.

**Acceptance:** statuses update local state and reach GB via the outbox. **Dependencies:** Task 9 (messages repo), Task 8.

---

### Task 13: Security, validation, correlation logging, graceful shutdown

**Objective:** Harden the edges — zod request validation on every route, correlation ids threaded inbound→outbox, and graceful shutdown that drains the worker and closes the pool.

**Files:**
- Create: `src/logging/request-context.ts`
- Modify: `src/http/app.ts` (validation + request id hook), `src/outbox/worker.ts` (log correlation id), `src/server.ts` (SIGTERM/SIGINT handlers)
- Test: `test/integration/shutdown.test.ts`, `test/integration/validation.test.ts`

**Interfaces:**
- Produces: `withCorrelationId(id, fn)` / child logger per inbound event; graceful `shutdown()`.

- [ ] **Step 1: Write failing tests.** malformed webhook JSON → 400 (not 500); a correlation id set at inbound appears on the outbox job's log lines; `shutdown()` stops accepting, waits for an in-flight job, then resolves.
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Implement validation (zod schemas on routes), request-id hook, correlation propagation into the outbox payload/logs, signal handlers.
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `feat: validation, correlation logging, graceful shutdown`.

**Acceptance:** bad input is 4xx; logs are traceable end-to-end; shutdown loses no in-flight work. **Dependencies:** Tasks 5, 8, 10.

---

### Task 14: Integration & end-to-end flow tests

**Objective:** Prove both Phase-1 flows end-to-end against the fakes, including the failure paths that define the anti-goals.

**Files:**
- Create: `test/e2e/inbound-to-telegram.e2e.test.ts`, `test/e2e/telegram-reply-to-whatsapp.e2e.test.ts`, `test/e2e/gb-down-resilience.e2e.test.ts`, `test/fixtures/*`
- Test: the above.

**Interfaces:**
- Consumes: the whole app + worker wired with `FakeGuidedBoostClient` and nock-captured Meta/Telegram.

- [ ] **Step 1: Write failing tests.** Flow A: simulated Meta inbound → identify (fake) → record → captured Telegram relay with full card. Flow B: simulated agent Telegram reply (reply-to) → captured WhatsApp send → outbound recorded. Resilience: GB identify/record forced down → relay still delivered, inbound never lost, jobs retry and eventually record when GB recovers (Review Focus #3). Duplicate inbound POST → single relay (Review Focus #1).
- [ ] **Step 2: Run, verify fail.**
- [ ] **Step 3:** Wire the harness; add fixtures (real-shaped Meta + Telegram payloads).
- [ ] **Step 4: Run, verify pass** (`npm test` green).
- [ ] **Step 5: Commit** `test: end-to-end phase 1 flows and resilience`.

**Acceptance:** both flows + the key failure paths pass on fakes. **Dependencies:** Tasks 9–13.

---

### Task 15: Docker, Compose, README, runbook

**Objective:** One portable image, a local Compose that brings up service + Postgres + runs migrations, and docs to run/test and to finish the GB wiring once David delivers the contract.

**Files:**
- Create: `docker/Dockerfile` (multi-stage), `.dockerignore`, `README.md`
- Modify: `docker-compose.yml` (add the service; keep postgres)
- Test: `test/integration/smoke/compose-smoke.md` (documented manual smoke) + a scripted `/health`,`/ready` check.

- [ ] **Step 1:** Write a scripted smoke check asserting `/health` and `/ready` return 200 against the built image (skippable in CI without Docker).
- [ ] **Step 2: Run, verify fail** (no Dockerfile yet).
- [ ] **Step 3:** Multi-stage Dockerfile (build → slim runtime, non-root); Compose runs migrations then the service; README covers env setup (`.env.example`), `docker compose up`, `npm test`, the E2E strategy, and a **"Wiring Guided Boost"** section listing exactly what David must supply (spec §15) and the single module to edit (`http-client.ts` mapping layer).
- [ ] **Step 4: Run, verify pass.**
- [ ] **Step 5: Commit** `chore: docker, compose, readme, runbook`.

**Acceptance:** `docker compose up` yields a healthy, ready service on the fake GB; README gets a new engineer running and tells David exactly what's needed. **Dependencies:** Task 14.

---

## Self-Review

**Spec coverage:** §2 flows → Tasks 5/9/10/11/12; §4.5 confirm → Task 10; §5 schema → Task 2; §6 providers → Tasks 4/6; §7 GB adapter → Tasks 3/7; §8.1a relay decoupling → Task 9; §8.2a 24h window → Task 11; §9 endpoints → Tasks 1/2/5/10; §10 config → Task 1; §11 reliability/security → Tasks 2/8/13; §13 tests → Task 14; §14 Docker/runbook → Task 15. No uncovered section.

**Resequencing note:** the spec/your priority list places the outbox at step 7; this plan builds the outbox **table + repo** in Task 2 and the **worker** in Task 8, because durable inbound persistence (your step 4) and relay (step 5) must enqueue somewhere. Handlers still land in their prioritized tasks (9–12). All other areas follow your order.

**Type consistency:** `OutboxType`, repo method names (`upsertByPerson`, `insertIfNew`, `claimDue`), and handler types are defined once in their owning task's Interfaces block and referenced thereafter.

**Review Focus:** all seven items have a pinned test in an owning task (#1→5/8, #2→5, #3→8/9/14, #4→11, #5→10, #6→9, #7→4/6/9).

**Proportion:** code blocks are limited to signatures, exact spec copy (the agent notice, the media string), and test assertions — bodies are left to the implementer.
