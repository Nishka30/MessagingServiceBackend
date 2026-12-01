import { and, eq } from 'drizzle-orm';
import type { Db } from './client.js';
import { telegramRelays } from './schema.js';

export type TelegramRelay = typeof telegramRelays.$inferSelect;

export interface NewRelay {
  telegramChatId: string;
  telegramMessageId: string;
  conversationId: string;
  sourceMessageId: string;
  kind: 'relay' | 'pending_confirm';
  draftText?: string | null;
}

export class TelegramRelaysRepo {
  constructor(private readonly db: Db) {}

  async insert(r: NewRelay): Promise<void> {
    await this.db
      .insert(telegramRelays)
      .values({ ...r, draftText: r.draftText ?? null })
      .onConflictDoNothing();
  }

  async findBySource(sourceMessageId: string, kind = 'relay'): Promise<TelegramRelay | undefined> {
    const [row] = await this.db
      .select()
      .from(telegramRelays)
      .where(and(eq(telegramRelays.sourceMessageId, sourceMessageId), eq(telegramRelays.kind, kind)));
    return row;
  }
}
