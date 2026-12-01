import type { OutboxJob, OutboxType } from './repo.js';

/** Throw to retry/fail; return to succeed. */
export type OutboxHandler = (job: OutboxJob) => Promise<void>;

export class HandlerRegistry {
  private readonly handlers = new Map<OutboxType, OutboxHandler>();

  register(type: OutboxType, handler: OutboxHandler): void {
    this.handlers.set(type, handler);
  }

  get(type: OutboxType): OutboxHandler | undefined {
    return this.handlers.get(type);
  }
}
