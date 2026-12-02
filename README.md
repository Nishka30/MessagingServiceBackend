# Messaging Service

Headless messaging service that bridges **WhatsApp (Meta Cloud API)** and **Telegram** (the agent channel) with **Guided Boost** (GB), the system of record for people and conversations. There is no UI: customers message the business on WhatsApp, an agent replies from Telegram, and every message is recorded in GB.

## Phase 1 scope

- Inbound WhatsApp webhook: verify signature, persist durably, relay to the agent on Telegram.
- Agent reply from Telegram, sent back to the customer on WhatsApp (subject to the 24h customer-service window).
- Identify the person and record inbound/outbound messages and delivery status in Guided Boost.
- Reliable async delivery through a transactional outbox with retries and backoff.
- `/health` (liveness) and `/ready` (DB readiness).

## Architecture

- **Fastify** HTTP server (webhooks, health) and **Postgres via Drizzle ORM**.
- **Transactional outbox**: webhook handlers persist the message and enqueue jobs in one transaction; an in-process **worker** claims due jobs (with a visibility timeout to reclaim orphaned jobs), runs handlers (relay to Telegram, send WhatsApp, record to GB) and retries with exponential backoff up to `OUTBOX_MAX_ATTEMPTS`.
- **Providers behind interfaces** (WhatsApp, Telegram), so they can be faked in tests.
- **Guided Boost behind an adapter**: everything goes through `GuidedBoostClient` (`src/guidedboost/client.ts`), with a working `FakeGuidedBoostClient` and an `HttpGuidedBoostClient` whose wire mapping is a stub (see "Wiring Guided Boost").
- Migrations (`drizzle/`) run automatically on boot. `getDb` uses node-postgres for `postgres://` URLs and in-process PGlite otherwise.

## Local development

Prerequisites: Node >= 22, npm. Docker is optional.

```
npm ci
cp .env.example .env     # edit as needed
npm run dev
```

Without Docker, run on PGlite (in-process Postgres) with the fake GB: in `.env` set

```
DATABASE_URL=memory://
GUIDED_BOOST_MODE=fake
```

Only `DATABASE_URL` is required; WhatsApp/Telegram settings are optional locally. Other scripts: `npm run build` (emit `dist/`), `npm start` (run built output), `npm run lint` (type-check), `npm run db:generate` / `npm run db:migrate`.

## Testing

```
npx vitest run
```

On Windows, run it from a PowerShell working directory. Tests use PGlite and fakes; no Docker or network needed.

- `test/unit`: pure logic (config, providers, mapping, window rules, etc.).
- `test/integration`: DB repos, outbox worker, webhook endpoints, health/ready, shutdown, validation.
- `test/e2e`: full Phase 1 flows and resilience (inbound -> relay -> reply -> record; failure and retry paths) against fake providers and the fake GB.

The Docker smoke check is deliberately not part of this suite (see below).

## Run with Docker

```
cp .env.example .env     # optional; compose supplies defaults, GB defaults to fake
docker compose up --build
```

This starts Postgres 16 and the service (built from `docker/Dockerfile`: multi-stage, non-root, ships `dist/`, `drizzle/` and production `node_modules`). The service runs migrations on boot and starts once Postgres is healthy. The compose file overrides `DATABASE_URL` to point at the `postgres` service.

- `GET /health`: liveness, no DB.
- `GET /ready`: 200 when the DB responds, 503 otherwise.

Smoke check (needs the stack running; exits non-zero on failure, retries for up to `SMOKE_TIMEOUT_MS`, default 60000):

```
node scripts/smoke.mjs http://localhost:3000
```

See `test/integration/smoke/compose-smoke.md`.

## Configuration reference

Config is validated with zod at boot; empty values count as unset. See `.env.example`.

| Group | Variable | Default | Notes |
|---|---|---|---|
| App | `PORT` | 3000 | |
| App | `NODE_ENV` | development | |
| App | `LOG_LEVEL` | info | fatal, error, warn, info, debug, trace, silent |
| App | `DEFAULT_BRAND` | Himalayan Wonders | |
| DB | `DATABASE_URL` | **required** | `postgres://...` for Postgres; otherwise PGlite (e.g. `memory://`) |
| WhatsApp / Meta | `META_WHATSAPP_PHONE_NUMBER_ID` | | |
| | `META_WHATSAPP_ACCESS_TOKEN` | | |
| | `META_APP_SECRET` | | webhook signature verification |
| | `META_WEBHOOK_VERIFY_TOKEN` | | webhook subscription handshake |
| | `WHATSAPP_BUSINESS_NUMBER` | | |
| Telegram | `TELEGRAM_BOT_TOKEN` | | |
| | `TELEGRAM_AGENT_CHAT_ID` | | single agent chat (Phase 1) |
| | `TELEGRAM_WEBHOOK_SECRET` | | checked against the webhook secret-token header |
| Guided Boost | `GUIDED_BOOST_MODE` | fake | `fake` or `http` |
| | `GUIDED_BOOST_BASE_URL` | | needed for `http` |
| | `GUIDED_BOOST_API_KEY` | | needed for `http` |
| Outbox | `OUTBOX_MAX_ATTEMPTS` | 8 | |
| | `OUTBOX_BACKOFF_BASE_MS` | 1000 | |
| | `OUTBOX_POLL_INTERVAL_MS` | 1000 | |
| | `OUTBOX_VISIBILITY_TIMEOUT_MS` | 120000 | in-progress jobs older than this are reclaimed |

## Webhook setup

- **WhatsApp (Meta)**: in the Meta app's WhatsApp configuration set the callback URL to `https://<host>/webhooks/whatsapp` and the verify token to `META_WEBHOOK_VERIFY_TOKEN` (handled by the GET handshake). Set `META_APP_SECRET` so POST signatures are verified. Subscribe to the `messages` field.
- **Telegram**: register the bot webhook (Bot API `setWebhook`) with url `https://<host>/webhooks/telegram` and `secret_token` equal to `TELEGRAM_WEBHOOK_SECRET`.
- In Phase 1 the single agent chat is configured by env: `TELEGRAM_AGENT_CHAT_ID`.

Both endpoints must be reachable over public HTTPS (use a tunnel for local testing).

## Wiring Guided Boost (handoff for David)

All GB access is behind the `GuidedBoostClient` interface (`src/guidedboost/client.ts`). A working `FakeGuidedBoostClient` is what runs today (`GUIDED_BOOST_MODE=fake`), and all tests use it.

The HTTP adapter lives entirely in `src/guidedboost/http-client.ts` (paths, JSON keys and mapping are ASSUMED and marked "confirm against GB contract"). To go live set `GUIDED_BOOST_MODE=http`, `GUIDED_BOOST_BASE_URL`, `GUIDED_BOOST_API_KEY` (and optionally `GUIDED_BOOST_AGENT_ID`). Http mode fails fast at startup if the URL or key is missing.

**What David must supply** (the adapter is wired using an ASSUMED wire format - paths, methods and JSON keys - that must be confirmed against the live GB contract; the single place to adjust is `src/guidedboost/http-client.ts`. Open questions):

1. The HTTP contract (endpoints, methods, auth scheme, request and response schemas) for each of:
   - identify (resolve/create a person from a WhatsApp number)
   - record inbound message
   - record outbound message
   - update message status (sent/delivered/read/failed)
   - get agent messaging settings
2. Does identify return a conversation id keyed by person + brand? If so, which field.
3. Does agent messaging settings return the Telegram agent chat id, or does it stay env-configured (`TELEGRAM_AGENT_CHAT_ID`)?
4. The idempotency key: which header or body field, and its expected format, so retries from the outbox do not create duplicate records.

## Known Phase 1 limitations

- Single Telegram agent chat (env-configured); no routing across agents.
- Media is preserved and surfaced to the agent but not downloaded or re-hosted.
- If the 24h WhatsApp window has expired, the reply is blocked and the agent is notified; template messages are not implemented yet.
- Tests run on PGlite; production uses Postgres. Behavior is intended to match but only Postgres is exercised by the compose stack.
- The outbox worker runs in-process and assumes a single service instance.
- The Dockerfile and compose file were authored without a local Docker engine; run the smoke check on first use.
