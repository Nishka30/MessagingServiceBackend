import { z } from 'zod';

const optionalStr = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().min(1).optional(),
);

export const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.string().default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  META_WHATSAPP_PHONE_NUMBER_ID: optionalStr,
  META_WHATSAPP_ACCESS_TOKEN: optionalStr,
  META_APP_SECRET: optionalStr,
  META_WEBHOOK_VERIFY_TOKEN: optionalStr,
  WHATSAPP_BUSINESS_NUMBER: optionalStr,

  TELEGRAM_BOT_TOKEN: optionalStr,
  TELEGRAM_AGENT_CHAT_ID: optionalStr,
  // Optional comma-separated list of ADDITIONAL receive-only relay recipients. The authorized agent
  // (TELEGRAM_AGENT_CHAT_ID / GB-discovered) is always included and remains the only chat allowed to reply.
  TELEGRAM_AGENT_CHAT_IDS: optionalStr,
  TELEGRAM_WEBHOOK_SECRET: optionalStr,

  GUIDED_BOOST_MODE: z.enum(['fake', 'http']).default('fake'),
  GUIDED_BOOST_BASE_URL: optionalStr,
  GUIDED_BOOST_API_KEY: optionalStr,
  GUIDED_BOOST_AGENT_EMAIL: optionalStr,
  // Deployment-provided fallbacks (shared CallScheduler/GB host + the messaging-scoped key only).
  LEAD_API_BASE_URL: optionalStr,
  LEAD_API_KEY_MESSAGING: optionalStr,

  DEFAULT_BRAND: z.string().min(1).default('Himalayan Wonders'),

  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().positive().default(8),
  OUTBOX_BACKOFF_BASE_MS: z.coerce.number().int().positive().default(1000),
  OUTBOX_VISIBILITY_TIMEOUT_MS: z.coerce.number().int().positive().default(120000),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
