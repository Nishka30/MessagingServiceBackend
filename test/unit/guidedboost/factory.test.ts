import { describe, it, expect } from 'vitest';
import { createGuidedBoostClient } from '../../../src/guidedboost/index.js';
import { FakeGuidedBoostClient } from '../../../src/guidedboost/fake-client.js';
import { HttpGuidedBoostClient, NotWiredError } from '../../../src/guidedboost/http-client.js';
import type { AppConfig } from '../../../src/config/env.js';

const cfg = (o: Partial<AppConfig>) => ({ DEFAULT_BRAND: 'B', GUIDED_BOOST_MODE: 'fake', ...o }) as AppConfig;

describe('createGuidedBoostClient', () => {
  it('fake mode', () => {
    expect(createGuidedBoostClient(cfg({}))).toBeInstanceOf(FakeGuidedBoostClient);
  });
  it('http mode is unwired', async () => {
    const c = createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', GUIDED_BOOST_BASE_URL: 'http://x', GUIDED_BOOST_API_KEY: 'k' }));
    expect(c).toBeInstanceOf(HttpGuidedBoostClient);
    await expect(c.identifyGuest({ brand: 'B', phone: '1', text: '' })).rejects.toBeInstanceOf(NotWiredError);
    await expect(c.getAgentMessagingSettings({ brand: 'B' })).rejects.toBeInstanceOf(NotWiredError);
    await expect(c.updateMessageStatus({ providerMessageId: 'p', status: 's' })).rejects.toBeInstanceOf(NotWiredError);
  });
});
