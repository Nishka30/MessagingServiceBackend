import type { AppConfig } from '../config/env.js';
import type { GuidedBoostClient } from './client.js';
import { FakeGuidedBoostClient } from './fake-client.js';
import { HttpGuidedBoostClient } from './http-client.js';

/**
 * Effective GB credentials. GUIDED_BOOST_* are preferred; the deployment may instead supply
 * LEAD_API_BASE_URL and the messaging-scoped LEAD_API_KEY_MESSAGING. Never falls back to a
 * caller key (LEAD_API_KEY_CALLER lacks messaging scope).
 */
export function resolveGuidedBoostCredentials(
  config: Pick<AppConfig, 'GUIDED_BOOST_BASE_URL' | 'GUIDED_BOOST_API_KEY' | 'LEAD_API_BASE_URL' | 'LEAD_API_KEY_MESSAGING'>,
): { baseUrl?: string; apiKey?: string } {
  return {
    baseUrl: config.GUIDED_BOOST_BASE_URL ?? config.LEAD_API_BASE_URL,
    apiKey: config.GUIDED_BOOST_API_KEY ?? config.LEAD_API_KEY_MESSAGING,
  };
}

export function createGuidedBoostClient(config: AppConfig): GuidedBoostClient {
  if (config.GUIDED_BOOST_MODE === 'http') {
    const { baseUrl, apiKey } = resolveGuidedBoostCredentials(config);
    if (!baseUrl) {
      throw new Error(
        'GUIDED_BOOST_MODE=http requires a base URL: set GUIDED_BOOST_BASE_URL (or LEAD_API_BASE_URL)',
      );
    }
    if (!apiKey) {
      throw new Error(
        'GUIDED_BOOST_MODE=http requires an API key: set GUIDED_BOOST_API_KEY (or LEAD_API_KEY_MESSAGING)',
      );
    }
    return new HttpGuidedBoostClient({ baseUrl, apiKey, agentEmail: config.GUIDED_BOOST_AGENT_EMAIL });
  }
  return new FakeGuidedBoostClient();
}
