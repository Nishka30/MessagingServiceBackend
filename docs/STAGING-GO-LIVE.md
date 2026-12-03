# Messaging Service — Staging & Go-Live Runbook (Phase 1)

> **No secrets in this file.** It names environment variables only. Put real values
> in an untracked `.env` (local) or your deployment secret store. Never commit values.

This runbook operationalizes connecting the already-built, already-reviewed Phase 1
service to the real Guided Boost, WhatsApp Cloud API, and Telegram environments and
validating it end-to-end. The code is complete and tested on `feat/messaging-service-phase1`
(170 tests, tsc clean, build OK). What remains is deployment + live validation, which
must happen on a reachable staging host — it cannot be done from a sandbox with no
public HTTPS ingress.

---

## 1. Credential hygiene (do this first)

Any credential that has been pasted into a chat, ticket, email, or screenshot is
**compromised** and must be rotated before production:

- **Meta/WhatsApp:** regenerate the access token; **reset the App Secret** (Meta App
  dashboard → Settings → Basic). A reset App Secret invalidates the old one.
- **Telegram:** `@BotFather` → `/revoke` → issue a new bot token.
- Store the new values only in the deployment secret store / local `.env`.

The service already avoids logging secrets (the alerter sanitizes URLs/tokens; errors
are truncated). Keep it that way — never add a log line that prints a token or key.

---

## 2. Exact environment variables the service reads

These are the **canonical names the code actually reads** (`src/config/env.ts`). Note
the WhatsApp ones are prefixed `META_…`, not `WHATSAPP_…` — use these exact names or
the WhatsApp webhook route will not register.

| Variable (exact) | Purpose | Source |
|---|---|---|
| `DATABASE_URL` | Postgres connection (`postgres://…`) | staging/prod DB |
| `GUIDED_BOOST_MODE` | `fake` or `http` — set `http` for real GB | config |
| `GUIDED_BOOST_BASE_URL` | GB host root; adapter appends `/api/messaging/…` | **David** |
| `GUIDED_BOOST_API_KEY` | sent as `X-Lead-API-Key` | **David** (secret) |
| `GUIDED_BOOST_AGENT_ID` | agent identifier on outbound records | **David** (confirm format) |
| `META_WHATSAPP_ACCESS_TOKEN` | Graph API bearer token | Meta (secret) |
| `META_WHATSAPP_PHONE_NUMBER_ID` | WhatsApp phone number id | Meta |
| `META_APP_SECRET` | HMAC signing secret for webhook verification | Meta (secret) |
| `META_WEBHOOK_VERIFY_TOKEN` | GET-challenge verify token (you generate) | generate, e.g. `openssl rand -hex 32` |
| `WHATSAPP_BUSINESS_NUMBER` | the business number (display/reference) | Meta |
| `TELEGRAM_BOT_TOKEN` | bot token | Telegram (secret) |
| `TELEGRAM_AGENT_CHAT_ID` | David's numeric Telegram chat id | obtain live (§5) |
| `TELEGRAM_WEBHOOK_SECRET` | secret-token for `/webhooks/telegram` (you generate) | generate |
| `DEFAULT_BRAND` | defaults to `Himalayan Wonders` | config |
| `OUTBOX_*` | worker tuning (sensible defaults) | config |

> **Naming note:** an earlier spec draft listed `WHATSAPP_ACCESS_TOKEN`,
> `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`. The code
> uses the `META_…` names above (per "follow the existing configuration system"). If
> you would prefer the service to also accept the `WHATSAPP_…` names as aliases, that's
> a small, reviewed code change — say the word.

In `http` mode the service **fails fast at boot** if `GUIDED_BOOST_BASE_URL` or
`GUIDED_BOOST_API_KEY` is missing — intentional, so a half-configured client never runs.

---

## 2a. Exact commands (verified against `package.json` + routes)

Placeholders in `<…>` are set via env/secrets — never inline real values.

```bash
# Install + build (produces dist/server.js)
npm ci
npm run build

# Run database migrations (standalone CLI; reads DATABASE_URL, applies drizzle/0000–0002).
# Migrations ALSO run automatically on service boot — this is for an explicit pre-deploy run.
DATABASE_URL="postgres://<user>:<pass>@<host>:5432/<db>" npm run db:migrate

# Start the service (loads ./.env if present; in a container, env comes from the environment block)
npm start
#   dev loop instead: npm run dev

# Health (liveness) — expect HTTP 200 {"status":"ok"}
curl -fsS https://<staging-host>/health

# Readiness (DB reachable + migrations applied) — expect 200; 503 if DB down
curl -fsS https://<staging-host>/ready

# Configure the Telegram webhook (secret_token must equal TELEGRAM_WEBHOOK_SECRET)
curl -fsS -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  --data-urlencode "url=https://<staging-host>/webhooks/telegram" \
  --data-urlencode "secret_token=<TELEGRAM_WEBHOOK_SECRET>"

# Obtain David's Telegram chat id (after David sends the bot a message) → result[].message.chat.id
curl -fsS "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getUpdates"
# then set TELEGRAM_AGENT_CHAT_ID=<that numeric id>

# GB reachability only (does NOT hit a guessed endpoint; any status incl 401/404 proves reachable)
curl -sS -o /dev/null -w "%{http_code}\n" "https://<GUIDED_BOOST_BASE_URL>/"
```

**Meta WhatsApp webhook** is configured in the Meta App dashboard (not a curl): App →
WhatsApp → Configuration → Callback URL `https://<staging-host>/webhooks/whatsapp`,
Verify token = `META_WEBHOOK_VERIFY_TOKEN`, subscribe to the `messages` field. Meta then
calls `GET /webhooks/whatsapp` to verify; inbound `POST`s are HMAC-verified against
`META_APP_SECRET`.

**Verify Guided Boost connectivity (real):** there is no guessed health path — do NOT
probe invented endpoints. Once David confirms the contract (§7) + base URL + key and
`GUIDED_BOOST_MODE=http`, the real connectivity test is **one controlled `identify`**
observed end-to-end via a staging inbound message (§8 step 2–3).

---

## 3. Blockers to a real end-to-end test (what's genuinely needed)

1. **A reachable staging host** (public HTTPS) running the service + a real Postgres.
   Meta/Telegram push webhooks to it; a sandbox cannot receive them.
2. **Guided Boost wire-contract confirmation** — the adapter currently uses an
   **assumed** wire format (clearly marked in `src/guidedboost/http-client.ts`). Before
   any live GB call, David must confirm the items in §7. Do **not** guess these for
   production.
3. **`GUIDED_BOOST_BASE_URL` + `GUIDED_BOOST_API_KEY`** (not yet provided).
4. **`TELEGRAM_AGENT_CHAT_ID`** — David's numeric chat id (obtain per §5).
5. **Rotated credentials** (per §1).

Until 1–3 are in place, the service runs correctly in `GUIDED_BOOST_MODE=fake` but
cannot complete a real GB round-trip.

---

## 4. Deploy to staging

1. Provision Postgres; set `DATABASE_URL`.
2. Build & run the container (`docker/Dockerfile`, `docker-compose.yml`). Migrations
   (`drizzle/0000–0002`) run automatically on boot. *(Docker was authored but not
   executed in the build sandbox — the first `docker compose up --build` is its first
   real run; validate it here.)*
3. Set all §2 env vars in the deployment secret store. Set `GUIDED_BOOST_MODE=http`
   only once §7 is confirmed; otherwise keep `fake` to validate the non-GB path first.
4. Confirm liveness/readiness:
   - `GET /health` → 200 (liveness)
   - `GET /ready` → 200 (DB reachable, migrations applied); 503 if DB down.

---

## 5. Obtain `TELEGRAM_AGENT_CHAT_ID` (David's chat)

1. David opens the bot (`t.me/<bot-username>`) and sends it any message (e.g. `/start`).
2. Read the chat id once, out-of-band (do **not** bake the token into anything):
   `curl "https://api.telegram.org/bot<TOKEN>/getUpdates"` → `result[].message.chat.id`.
3. Set `TELEGRAM_AGENT_CHAT_ID` to that numeric id. The service's **agent-chat
   allowlist** then ignores any update from a different chat (fail-closed).

---

## 6. Register webhooks (public URL required)

- **WhatsApp (Meta App → WhatsApp → Configuration):**
  - Callback URL: `https://<staging-host>/webhooks/whatsapp`
  - Verify token: the value of `META_WEBHOOK_VERIFY_TOKEN`
  - Subscribe to the `messages` field. Meta calls `GET /webhooks/whatsapp` to verify;
    the service echoes the challenge when mode + token match.
  - Inbound `POST`s are HMAC-verified against `META_APP_SECRET` (bad signature → 401).
- **Telegram:**
  `curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" -d url=https://<staging-host>/webhooks/telegram -d secret_token=<TELEGRAM_WEBHOOK_SECRET>`
  The service checks the `X-Telegram-Bot-Api-Secret-Token` header (mismatch → 401) and
  the agent-chat allowlist.

---

## 7. Guided Boost contract — confirm before `GUIDED_BOOST_MODE=http` (§16 items)

The adapter is isolated in `src/guidedboost/http-client.ts`; every item below is an
**assumption to confirm**, and any correction stays in that one file:

1. **Exact endpoint paths** (assumed `/api/messaging/{identify,messages,status,agent-settings,activity}`).
2. **Exact HTTP methods** (assumed POST for writes, GET for reads).
3. **Exact request field names** (identify: `{brand,phone,text}`; messages:
   `{direction,brand,phone,conversationId,messageId,text,media,status,failureReason,agent}`;
   status: `{messageId,status,gbMessageId}`).
4. **Exact response field names** (identify: `conversationId`, `person.{id,firstName}`,
   `lead.{id,owner}`, `trip`, `agentActiveWithin45Min`; record: `{messageId}`;
   activity: `{agentActiveWithin45Min}`).
5. **Outbound `agent` value format** — what identifier GB expects (id / email / username)
   and the field name. The service injects `GUIDED_BOOST_AGENT_ID`.
6. **Dedup/idempotency for outbound records with no Meta message id** (window-expired /
   blocked sends have no Meta id → no GB-side dedup key). Confirm whether GB dedups
   these another way or accepts a client idempotency key — if the latter, the service
   already generates `gbrec-out:<key>` and sending it is a one-line adapter change.

Verify each against the live contract (one controlled call per operation) before real
customer traffic.

---

## 8. Controlled validation sequence (do before customer traffic)

1. `/health` 200 · `/ready` 200 · migrations applied.
2. GB connectivity: one controlled `identify` against the real base URL + key returns a
   parseable conversation/person/lead/owner/activity.
3. Send a controlled WhatsApp message from a test handset to the business number →
   confirm: inbound persisted, deduped, recorded in GB, relayed to Telegram with the
   guest card (first name · trip · phone · lead owner/`unassigned`).
4. Reply from Telegram (reply-to the relayed message) → confirm the customer receives
   the WhatsApp reply from the **business number** (never David's number), and the
   outbound is recorded in GB.
5. Confirm `sent/delivered/read` status updates propagate to GB.
6. Duplicate webhook (same Meta message id twice) → exactly one logical message/card.
7. Multi-message POST → each message persisted/processed independently.
8. GB 5xx (or brief outage) → the Telegram relay still reaches David; the inbound is not
   lost; GB record completes on recovery.
9. Reply after the 24h window → no free-form send; the attempt is recorded `failed`
   (`window_expired_no_template`) and David gets the "⛔ Reply not sent …" notice.
10. Inbound media (photo/voice/document) → not dropped; reference stored; David notified.

---

## 9. Observability checklist

- Structured JSON logs (pino) with a correlation id threaded inbound → outbox → worker.
- Outbox retry/backoff logged; dead-letter fires a sanitized Telegram alert.
- `/health` (liveness) and `/ready` (DB readiness). Graceful shutdown drains in-flight
  outbox work before closing the DB.
- Confirm no secret appears in any log line during the §8 run.

---

## 10. Production-readiness classification (honest)

- **Code:** ready for staging. All Phase-1 behavior is implemented and unit/integration/
  e2e-tested against fakes; GB is behind a confirmed-pending adapter.
- **Live E2E:** **blocked** until a reachable staging host is deployed, the GB wire
  contract + base URL + key are confirmed, `TELEGRAM_AGENT_CHAT_ID` is obtained, and
  credentials are rotated.
- **Production:** not until the §8 staging sequence has actually passed on real
  providers. Do not claim production readiness before that.
