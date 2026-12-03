import { getCorrelationId } from './request-context.js';
import { pino, type Logger } from 'pino';

export function createLogger(level: string, destination?: NodeJS.WritableStream): Logger {
  return pino({
    level,
    // Handler-level logs inherit the ambient correlation id (set per request / per outbox job).
    mixin: () => {
      const id = getCorrelationId();
      return id ? { correlationId: id } : {};
    },
  }, destination);
}
