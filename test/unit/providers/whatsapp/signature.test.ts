import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyWhatsAppSignature } from '../../../../src/providers/whatsapp/signature.js';

const secret = 'app-secret';
const body = Buffer.from('{"hello":"world"}');
const sign = (b: Buffer) => 'sha256=' + createHmac('sha256', secret).update(b).digest('hex');

describe('verifyWhatsAppSignature', () => {
  it('accepts a valid signature', () => {
    expect(verifyWhatsAppSignature(body, sign(body), secret)).toBe(true);
  });
  it('rejects a tampered body', () => {
    expect(verifyWhatsAppSignature(Buffer.from('{"hello":"evil"}'), sign(body), secret)).toBe(false);
  });
  it('rejects wrong secret', () => {
    expect(verifyWhatsAppSignature(body, sign(body), 'other')).toBe(false);
  });
  it('rejects wrong-length, garbage, missing headers without throwing', () => {
    expect(verifyWhatsAppSignature(body, 'sha256=abc', secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, 'garbage', secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, '', secret)).toBe(false);
    expect(verifyWhatsAppSignature(body, undefined as unknown as string, secret)).toBe(false);
  });
});
