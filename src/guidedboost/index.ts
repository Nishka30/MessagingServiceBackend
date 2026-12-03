import type { AppConfig } from '../config/env.js';
import type { GuidedBoostClient } from './client.js';
import { FakeGuidedBoostClient } from './fake-client.js';
import { HttpGuidedBoostClient } from './http-client.js';

export function createGuidedBoostClient(config: AppConfig): GuidedBoostClient {
  if (config.GUIDED_BOOST_MODE === 'http') {
    if (!config.GUIDED_BOOST_BASE_URL || !config.GUIDED_BOOST_API_KEY) {
      throw new Error(
        'GUIDED_BOOST_MODE=http requires GUIDED_BOOST_BASE_URL and GUIDED_BOOST_API_KEY to be set',
      );
    }
    return new HttpGuidedBoostClient({
      baseUrl: config.GUIDED_BOOST_BASE_URL,
      apiKey: config.GUIDED_BOOST_API_KEY,
      agentEmail: config.GUIDED_BOOST_AGENT_EMAIL,
    });
  }
  return new FakeGuidedBoostClient();
}
