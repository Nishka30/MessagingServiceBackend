import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const als = new AsyncLocalStorage<{ correlationId: string }>();

const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Accept a caller-supplied id only if it is short and log-safe; otherwise mint a fresh one. */
export function newCorrelationId(candidate?: unknown): string {
  return typeof candidate === 'string' && SAFE_ID.test(candidate) ? candidate : randomUUID();
}

/** Run fn with `id` as the ambient correlation id (propagates across awaits). */
export function withCorrelationId<T>(id: string, fn: () => T): T {
  return als.run({ correlationId: id }, fn);
}

export function getCorrelationId(): string | undefined {
  return als.getStore()?.correlationId;
}

/** Run fn under the correlation id of an inbound Fastify request (req.id is minted by genReqId). */
export function inRequestContext<T>(req: { id: string }, fn: () => T): T {
  return withCorrelationId(req.id, fn);
}
