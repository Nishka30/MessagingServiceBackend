import type { AppConfig } from '../config/env.js';
import type { GuidedBoostClient } from './client.js';
import { FakeGuidedBoostClient } from './fake-client.js';
import { HttpGuidedBoostClient } from './http-client.js';

export function createGuidedBoostClient(config: AppConfig): GuidedBoostClient {
  if (config.GUIDED_BOOST_MODE === 'http') {
    return new HttpGuidedBoostClient({
      baseUrl: config.GUIDED_BOOST_BASE_URL,
      apiKey: config.GUIDED_BOOST_API_KEY,
    });
  }
  return new FakeGuidedBoostClient();
}
