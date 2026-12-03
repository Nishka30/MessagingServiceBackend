import { describe, expect, it } from 'vitest';
import { WhatsAppCloudProvider } from '../../../../src/providers/whatsapp/provider.js';

const p = new WhatsAppCloudProvider({
  phoneNumberId: '123', accessToken: 't', appSecret: 's', verifyToken: 'vt', defaultBrand: 'acme',
});

describe('verifyChallenge', () => {
  it('returns challenge on match', () => {
    expect(p.verifyChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'vt', 'hub.challenge': 'abc' })).toBe('abc');
  });
  it('null on wrong mode', () => {
    expect(p.verifyChallenge({ 'hub.mode': 'x', 'hub.verify_token': 'vt', 'hub.challenge': 'abc' })).toBeNull();
  });
  it('null when configured verify token is empty, even if supplied token is empty', () => {
    const empty = new WhatsAppCloudProvider({
      phoneNumberId: '1', accessToken: 't', appSecret: 's', verifyToken: '', defaultBrand: 'acme',
    });
    expect(empty.verifyChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': 'abc' })).toBeNull();
  });
  it('null on wrong token', () => {
    expect(p.verifyChallenge({ 'hub.mode': 'subscribe', 'hub.verify_token': 'no', 'hub.challenge': 'abc' })).toBeNull();
  });
});
