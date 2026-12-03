import { describe, it, expect } from 'vitest';
import { loadConfig } from '../../../src/config/env.js';

describe('loadConfig', () => {
  it('throws listing missing required keys', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('returns typed values with defaults for a complete fixture', () => {
    const cfg = loadConfig({ DATABASE_URL: 'postgres://u:p@localhost:5432/db', PORT: '4000' });
    expect(cfg.DATABASE_URL).toBe('postgres://u:p@localhost:5432/db');
    expect(cfg.PORT).toBe(4000);
    expect(cfg.NODE_ENV).toBe('development');
    expect(cfg.LOG_LEVEL).toBe('info');
    expect(cfg.DEFAULT_BRAND).toBe('Himalayan Wonders');
    expect(cfg.GUIDED_BOOST_MODE).toBe('fake');
    expect(cfg.OUTBOX_MAX_ATTEMPTS).toBe(8);
    expect(cfg.OUTBOX_BACKOFF_BASE_MS).toBe(1000);
    expect(cfg.OUTBOX_POLL_INTERVAL_MS).toBe(1000);
    expect(cfg.TELEGRAM_BOT_TOKEN).toBeUndefined();
  });

  it('rejects an invalid GUIDED_BOOST_MODE', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', GUIDED_BOOST_MODE: 'bogus' })).toThrow(/GUIDED_BOOST_MODE/);
  });

  it('treats blank optionals as unset', () => {
    const cfg = loadConfig({ DATABASE_URL: 'x', META_APP_SECRET: '', TELEGRAM_BOT_TOKEN: '' });
    expect(cfg.META_APP_SECRET).toBeUndefined();
    expect(cfg.TELEGRAM_BOT_TOKEN).toBeUndefined();
  });

  it('accepts the optional LEAD_API_BASE_URL / LEAD_API_KEY_MESSAGING fallbacks', () => {
    const cfg = loadConfig({ DATABASE_URL: 'x', LEAD_API_BASE_URL: 'https://gb.test', LEAD_API_KEY_MESSAGING: 'k' });
    expect(cfg.LEAD_API_BASE_URL).toBe('https://gb.test');
    expect(cfg.LEAD_API_KEY_MESSAGING).toBe('k');
    expect(loadConfig({ DATABASE_URL: 'x' }).LEAD_API_KEY_MESSAGING).toBeUndefined();
  });

  it('rejects an invalid PORT and an invalid LOG_LEVEL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ DATABASE_URL: 'x', LOG_LEVEL: 'loud' })).toThrow(/LOG_LEVEL/);
  });
});
