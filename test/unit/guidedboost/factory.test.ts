import { describe, it, expect } from 'vitest';
import { createGuidedBoostClient } from '../../../src/guidedboost/index.js';
import { FakeGuidedBoostClient } from '../../../src/guidedboost/fake-client.js';
import { HttpGuidedBoostClient } from '../../../src/guidedboost/http-client.js';
import type { AppConfig } from '../../../src/config/env.js';

const cfg = (o: Partial<AppConfig>) => ({ DEFAULT_BRAND: 'B', GUIDED_BOOST_MODE: 'fake', ...o }) as AppConfig;

describe('createGuidedBoostClient', () => {
  it('fake mode', () => {
    expect(createGuidedBoostClient(cfg({}))).toBeInstanceOf(FakeGuidedBoostClient);
  });
  it('http mode with baseUrl+apiKey returns the http client', () => {
    const c = createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', GUIDED_BOOST_BASE_URL: 'http://x', GUIDED_BOOST_API_KEY: 'k' }));
    expect(c).toBeInstanceOf(HttpGuidedBoostClient);
  });
  it('http mode fails fast without baseUrl or apiKey', () => {
    expect(() => createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http' }))).toThrow(/GUIDED_BOOST_BASE_URL/);
    expect(() => createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', GUIDED_BOOST_BASE_URL: 'http://x' }))).toThrow(/API_KEY/);
    expect(() => createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', GUIDED_BOOST_API_KEY: 'k' }))).toThrow(/BASE_URL/);
  });
});
