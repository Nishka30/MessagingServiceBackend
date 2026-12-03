import { describe, expect, it } from 'vitest';
import { describeMedia } from '../../../src/domain/media.js';

describe('describeMedia', () => {
  it('describes an image placeholder', () => {
    expect(describeMedia({ type: 'image' })).toBe('📎 media received (image) — not yet downloaded');
  });
});
