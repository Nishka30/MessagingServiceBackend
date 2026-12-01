import { describe, expect, it } from 'vitest';
import { TelegramProvider } from '../../../../src/providers/telegram/provider.js';

const p = new TelegramProvider({ botToken: 't', webhookSecret: 'sekret' });
describe('verifySecret', () => {
  it('matches', () => expect(p.verifySecret('sekret')).toBe(true));
  it('mismatch', () => expect(p.verifySecret('sekrex')).toBe(false));
  it('missing header', () => expect(p.verifySecret(undefined)).toBe(false));
  it('unequal length does not throw', () => expect(p.verifySecret('x')).toBe(false));
  it('empty configured secret', () => {
    expect(new TelegramProvider({ botToken: 't', webhookSecret: '' }).verifySecret('')).toBe(false);
  });
});
