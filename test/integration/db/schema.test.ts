import { describe, it, expect, afterEach } from 'vitest';
import { sql } from 'drizzle-orm';
import { getDb, type DbHandle } from '../../../src/db/client.js';
import { runMigrations } from '../../../src/db/migrate.js';
import { inboundEvents, conversations } from '../../../src/db/schema.js';

let h: DbHandle;
afterEach(async () => {
  await h.close();
});

async function fresh() {
  h = await getDb({ DATABASE_URL: 'memory://' });
  await runMigrations(h);
  return h.db;
}

describe('schema', () => {
  it('creates all tables', async () => {
    const db = await fresh();
    const r = (await db.execute(
      sql`select table_name from information_schema.tables where table_schema='public'`,
    )) as unknown as { rows: { table_name: string }[] };
    const names = r.rows.map((x) => x.table_name);
    for (const t of ['inbound_events', 'conversations', 'messages', 'telegram_relays', 'outbox']) {
      expect(names).toContain(t);
    }
  });

  it('rejects duplicate event_key', async () => {
    const db = await fresh();
    const row = { provider: 'meta', eventKey: 'k1', kind: 'message', payload: {}, rawPost: {} };
    await db.insert(inboundEvents).values(row);
    await expect(db.insert(inboundEvents).values(row)).rejects.toThrow();
  });

  it('rejects duplicate (brand, person_key)', async () => {
    const db = await fresh();
    const row = { brand: 'B', waPhone: '1', personKey: 'p' };
    await db.insert(conversations).values(row);
    await expect(db.insert(conversations).values(row)).rejects.toThrow();
  });
});
