import { eq } from 'drizzle-orm';
import type { Db } from './client.js';
import { inboundEvents } from './schema.js';

export interface NewInboundEvent {
  eventKey: string;
  provider: string;
  providerMessageId: string | null;
  kind: 'message' | 'status' | 'unparsed';
  state?: string;
  lastError?: string | null;
  payload: unknown;
  rawPost: unknown;
}

export class InboundEventsRepo {
  constructor(private readonly db: Db) {}

  async insertIfNew(event: NewInboundEvent, exec: Db = this.db): Promise<{ inserted: boolean; id: string }> {
    const rows = await exec
      .insert(inboundEvents)
      .values({
        eventKey: event.eventKey,
        provider: event.provider,
        providerMessageId: event.providerMessageId,
        kind: event.kind,
        payload: event.payload ?? {},
        rawPost: event.rawPost ?? null,
        ...(event.state ? { state: event.state } : {}),
        ...(event.lastError ? { lastError: event.lastError } : {}),
      })
      .onConflictDoNothing({ target: inboundEvents.eventKey })
      .returning({ id: inboundEvents.id });
    if (rows[0]) return { inserted: true, id: rows[0].id };
    const [existing] = await exec
      .select({ id: inboundEvents.id })
      .from(inboundEvents)
      .where(eq(inboundEvents.eventKey, event.eventKey));
    return { inserted: false, id: existing!.id };
  }
}
