import { describe, it, expect } from 'vitest';
import { createGuidedBoostClient, resolveGuidedBoostCredentials } from '../../../src/guidedboost/index.js';
import { FakeGuidedBoostClient } from '../../../src/guidedboost/fake-client.js';
import { HttpGuidedBoostClient } from '../../../src/guidedboost/http-client.js';
import { loadConfig } from '../../../src/config/env.js';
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
  it('falls back to LEAD_API_BASE_URL / LEAD_API_KEY_MESSAGING when GUIDED_BOOST_* unset', () => {
    const c = createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', LEAD_API_BASE_URL: 'http://lead', LEAD_API_KEY_MESSAGING: 'mk' }));
    expect(c).toBeInstanceOf(HttpGuidedBoostClient);
    expect((c as HttpGuidedBoostClient).opts).toMatchObject({ baseUrl: 'http://lead', apiKey: 'mk' });
  });
  it('GUIDED_BOOST_* take precedence over the LEAD_API_* fallbacks', () => {
    expect(resolveGuidedBoostCredentials({
      GUIDED_BOOST_BASE_URL: 'a', GUIDED_BOOST_API_KEY: 'b', LEAD_API_BASE_URL: 'c', LEAD_API_KEY_MESSAGING: 'd',
    })).toEqual({ baseUrl: 'a', apiKey: 'b' });
  });
  it('never uses a caller key: caller-only env fails fast', () => {
    const config = loadConfig({
      DATABASE_URL: 'x', GUIDED_BOOST_MODE: 'http', LEAD_API_BASE_URL: 'http://lead', LEAD_API_KEY_CALLER: 'caller-value',
    });
    expect(() => createGuidedBoostClient(config)).toThrow(/API key/);
  });
  it('uses GUIDED_BOOST_API_KEY, not the caller key, when both present', () => {
    const config = loadConfig({
      DATABASE_URL: 'x', GUIDED_BOOST_MODE: 'http', LEAD_API_BASE_URL: 'http://lead',
      GUIDED_BOOST_API_KEY: 'gb-value', LEAD_API_KEY_CALLER: 'caller-value',
    });
    const c = createGuidedBoostClient(config) as HttpGuidedBoostClient;
    expect(c.opts.apiKey).toBe('gb-value');
  });
  it('fails fast when neither name provides the base url or key', () => {
    expect(() => createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', LEAD_API_KEY_MESSAGING: 'mk' }))).toThrow(/LEAD_API_BASE_URL/);
    expect(() => createGuidedBoostClient(cfg({ GUIDED_BOOST_MODE: 'http', LEAD_API_BASE_URL: 'http://l' }))).toThrow(/LEAD_API_KEY_MESSAGING/);
  });
});
