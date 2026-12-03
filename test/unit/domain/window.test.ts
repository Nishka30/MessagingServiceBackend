import { describe, it, expect } from 'vitest';
import { isWindowValid } from '../../../src/domain/window.js';

const now = new Date('2026-12-01T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const H = 3_600_000;
const M = 60_000;

describe('isWindowValid', () => {
  it('valid at 23h59m', () => expect(isWindowValid(ago(23 * H + 59 * M), now)).toBe(true));
  it('invalid at 24h01m', () => expect(isWindowValid(ago(24 * H + M), now)).toBe(false));
  it('invalid at exactly 24h', () => expect(isWindowValid(ago(24 * H), now)).toBe(false));
  it('false when null', () => expect(isWindowValid(null, now)).toBe(false));
  it('honours custom hours', () => expect(isWindowValid(ago(2 * H), now, 1)).toBe(false));
});
