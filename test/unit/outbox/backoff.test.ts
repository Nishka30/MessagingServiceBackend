import { describe, it, expect } from 'vitest';
import { nextAttemptAt, MAX_DELAY_MS } from '../../../src/outbox/backoff.js';

const now = new Date('2026-01-01T00:00:00Z');
const delay = (a: number, b = 1000) => nextAttemptAt(a, b, now).getTime() - now.getTime();

describe('nextAttemptAt', () => {
  it('stays within jittered exponential bound and is positive', () => {
    for (let a = 0; a < 6; a++) {
      for (let i = 0; i < 50; i++) {
        const d = delay(a);
        expect(d).toBeGreaterThan(0);
        expect(d).toBeGreaterThanOrEqual(1000 * 2 ** a * 0.5 - 1);
        expect(d).toBeLessThanOrEqual(1000 * 2 ** a);
      }
    }
  });
  it('grows with attempts', () => {
    const avg = (a: number) => Array.from({ length: 200 }, () => delay(a)).reduce((x, y) => x + y) / 200;
    expect(avg(1)).toBeGreaterThan(avg(0));
    expect(avg(3)).toBeGreaterThan(avg(1));
  });
  it('respects the cap', () => {
    for (let i = 0; i < 50; i++) {
      expect(delay(40)).toBeLessThanOrEqual(MAX_DELAY_MS);
      expect(delay(40)).toBeGreaterThan(0);
    }
  });
});
