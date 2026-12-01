import { describe, expect, it } from 'vitest';
import { normalizePhone, personKey } from '../../../src/domain/person.js';

describe('normalizePhone', () => {
  it('strips all non-digits', () => {
    expect(normalizePhone('+1 (415) 555-0100')).toBe('14155550100');
  });
});

describe('personKey', () => {
  it('is case/space-insensitive on brand and normalizes phone', () => {
    expect(personKey('Himalayan Wonders', '+14155550100')).toBe(
      personKey('  himalayan   wonders ', '14155550100'),
    );
  });
  it('differs for different brands or phones', () => {
    expect(personKey('A', '1')).not.toBe(personKey('B', '1'));
    expect(personKey('A', '1')).not.toBe(personKey('A', '2'));
  });
});
