import { loadConfig, type AppConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';
import { buildApp } from './http/app.js';

async function main(): Promise<void> {
  let config: AppConfig;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    // Config is invalid, so the validated LOG_LEVEL is unavailable; log at default level.
    createLogger('info').fatal((err as Error).message);
    process.exit(1);
  }
  const app = buildApp({ logger: createLogger(config.LOG_LEVEL) });
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
