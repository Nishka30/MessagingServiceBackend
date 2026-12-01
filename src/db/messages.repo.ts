import { and, eq } from 'drizzle-orm';
import type { Db } from './client.js';
import { messages } from './schema.js';
import type { MediaRef } from '../providers/provider.types.js';

export type MessageRow = typeof messages.$inferSelect;

export interface NewInbound {
  providerMessageId: string;
  text?: string | null;
  media?: MediaRef | null;
  status: string;
}

export class MessagesRepo {
  constructor(private readonly db: Db) {}

  /** Retry-safe: returns the existing row when this provider message was already stored. */
  async insertInboundIfNew(conversationId: string, m: NewInbound): Promise<MessageRow> {
    const [existing] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.provider, 'whatsapp'),
          eq(messages.direction, 'inbound'),
          eq(messages.providerMessageId, m.providerMessageId),
        ),
      );
    if (existing) return existing;
    const [row] = await this.db
      .insert(messages)
      .values({
        conversationId,
        direction: 'inbound',
        provider: 'whatsapp',
        providerMessageId: m.providerMessageId,
        text: m.text ?? null,
        media: m.media ?? null,
        status: m.status,
      })
      .returning();
    return row!;
  }

  async getById(id: string): Promise<MessageRow | undefined> {
    const [row] = await this.db.select().from(messages).where(eq(messages.id, id));
    return row;
  }

  async setGbMessageId(id: string, gbMessageId: string): Promise<void> {
    await this.db.update(messages).set({ gbMessageId }).where(eq(messages.id, id));
  }
}
