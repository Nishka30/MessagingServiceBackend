import { describe, it, expect } from 'vitest';
import { Writable } from 'node:stream';
import { createLogger } from '../../../src/logging/logger.js';
import { withCorrelationId } from '../../../src/logging/request-context.js';

describe('createLogger mixin', () => {
  it('adds the ambient correlation id, and nothing when absent', () => {
    const lines: Record<string, unknown>[] = [];
    const out = new Writable({
      write(c, _e, cb) {
        lines.push(JSON.parse(String(c)));
        cb();
      },
    });
    const log = createLogger('info', out);
    withCorrelationId('abc', () => log.info('in'));
    log.info('out');
    expect(lines[0]!.correlationId).toBe('abc');
    expect(lines[1]!.correlationId).toBeUndefined();
  });
});
