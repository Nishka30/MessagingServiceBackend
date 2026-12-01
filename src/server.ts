import { loadConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';
import { buildApp } from './http/app.js';

async function main(): Promise<void> {
  const log = createLogger(process.env.LOG_LEVEL ?? 'info');
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    log.fatal((err as Error).message);
    process.exit(1);
  }
  const app = buildApp();
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
