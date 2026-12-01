import { sql } from 'drizzle-orm';
import { loadConfig, type AppConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';
import { buildApp } from './http/app.js';
import { getDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { InboundEventsRepo } from './db/inbound-events.repo.js';
import { OutboxRepo } from './outbox/repo.js';
import { WhatsAppCloudProvider } from './providers/whatsapp/provider.js';

async function main(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    // Config is invalid, so the validated LOG_LEVEL is unavailable; log at default level.
    createLogger('info').fatal((err as Error).message);
    process.exit(1);
  }
  const handle = await getDb(config);
  await runMigrations(handle);
  const app = buildApp({
    logger: createLogger(config.LOG_LEVEL),
    // Only expose the webhook when an app secret is configured (never verify against an empty secret).
    whatsappProvider: config.META_APP_SECRET
      ? new WhatsAppCloudProvider({
          phoneNumberId: config.META_WHATSAPP_PHONE_NUMBER_ID ?? '',
          accessToken: config.META_WHATSAPP_ACCESS_TOKEN ?? '',
          appSecret: config.META_APP_SECRET,
          verifyToken: config.META_WEBHOOK_VERIFY_TOKEN ?? '',
          defaultBrand: config.DEFAULT_BRAND,
        })
      : undefined,
    db: handle.db,
    inboundEventsRepo: new InboundEventsRepo(handle.db),
    outboxRepo: new OutboxRepo(handle.db),
    checkReady: async () => {
      await handle.db.execute(sql`select 1`);
      return true;
    },
  });
  if (!config.META_APP_SECRET) {
    app.log.warn('META_APP_SECRET not set: /webhooks/whatsapp is NOT registered');
  }
  app.addHook('onClose', async () => {
    await handle.close();
  });
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
