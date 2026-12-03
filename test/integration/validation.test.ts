import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { getDb, type DbHandle } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';
import { OutboxRepo } from '../../src/outbox/repo.js';
import { InboundEventsRepo } from '../../src/db/inbound-events.repo.js';
import { ConversationsRepo } from '../../src/db/conversations.repo.js';
import { TelegramRelaysRepo } from '../../src/db/telegram-relays.repo.js';
import { WhatsAppCloudProvider } from '../../src/providers/whatsapp/provider.js';
import { TelegramProvider } from '../../src/providers/telegram/provider.js';
import { buildApp } from '../../src/http/app.js';

const SECRET = 'app-secret';
const TG = 'tg-secret';
let h: DbHandle;
let app: FastifyInstance;
beforeAll(async () => {
  h = await getDb({ DATABASE_URL: 'memory://' });
  await runMigrations(h);
  app = buildApp({
    logger: pino({ level: 'silent' }),
    whatsappProvider: new WhatsAppCloudProvider({
      phoneNumberId: 'p', accessToken: 't', appSecret: SECRET, verifyToken: 'v', defaultBrand: 'b',
    }),
    db: h.db,
    inboundEventsRepo: new InboundEventsRepo(h.db),
    outboxRepo: new OutboxRepo(h.db),
    telegramProvider: new TelegramProvider({ botToken: 'x', webhookSecret: TG }),
    conversationsRepo: new ConversationsRepo(h.db),
    telegramRelaysRepo: new TelegramRelaysRepo(h.db),
    agentChatId: '42',
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await h.close();
});

const sign = (raw: string) => 'sha256=' + createHmac('sha256', SECRET).update(raw).digest('hex');
const wa = (raw: string, signature?: string) =>
  app.inject({
    method: 'POST',
    url: '/webhooks/whatsapp',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? sign(raw) },
    payload: raw,
  });
const tg = (raw: string, secret = TG) =>
  app.inject({
    method: 'POST',
    url: '/webhooks/telegram',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    payload: raw,
  });

describe('request validation', () => {
  it('whatsapp: malformed JSON -> 400', async () => {
    expect((await wa('{not json')).statusCode).toBe(400);
  });
  it.each(['null', '[]', '"str"', '42', '{"entry":"x"}'])('whatsapp: signed body %s is not a 5xx', async (raw) => {
    const code = (await wa(raw)).statusCode;
    expect(code).toBeGreaterThanOrEqual(200);
    expect(code).toBeLessThan(500);
  });
  it('whatsapp: bad signature stays 401', async () => {
    expect((await wa('{}', 'sha256=deadbeef')).statusCode).toBe(401);
  });
  it('whatsapp: GET challenge with array/garbage query -> 403 not 500', async () => {
    const res = await app.inject({ method: 'GET', url: '/webhooks/whatsapp?hub.mode=subscribe&hub.challenge=1&hub.challenge=2' });
    expect(res.statusCode).toBe(403);
  });
  it('telegram: malformed JSON -> 400', async () => {
    expect((await tg('{not json')).statusCode).toBe(400);
  });
  it.each(['null', '[]', '"s"', '{"message":"x"}', '{"message":{"chat":null}}'])('telegram: body %s is not a 5xx', async (raw) => {
    const code = (await tg(raw)).statusCode;
    expect(code).toBeLessThan(500);
  });
  it('telegram: bad secret stays 401', async () => {
    expect((await tg('{}', 'nope')).statusCode).toBe(401);
  });
});
