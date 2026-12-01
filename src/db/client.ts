import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import * as schema from './schema.js';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type DbHandle =
  | { driver: 'pg'; db: Db; raw: pg.Pool; close: () => Promise<void> }
  | { driver: 'pglite'; db: Db; raw: PGlite; close: () => Promise<void> };

const PG_URL = /^postgres(ql)?:\/\//;

/** node-postgres for postgres:// URLs; otherwise in-process PGlite (memory:// or a file path). */
export async function getDb(config: { DATABASE_URL: string }): Promise<DbHandle> {
  const url = config.DATABASE_URL;
  if (PG_URL.test(url)) {
    const raw = new pg.Pool({ connectionString: url });
    const db = drizzlePg(raw, { schema }) as unknown as Db;
    return { driver: 'pg', db, raw, close: () => raw.end() };
  }
  const raw = new PGlite(url === 'memory://' ? undefined : url);
  await raw.waitReady;
  const db = drizzlePglite(raw, { schema }) as unknown as Db;
  return { driver: 'pglite', db, raw, close: () => raw.close() };
}
