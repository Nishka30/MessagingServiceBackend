import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDb, type DbHandle } from '../../../src/db/client.js';
import { runMigrations } from '../../../src/db/migrate.js';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { OutboxRepo, claimQuery } from '../../../src/outbox/repo.js';

let h: DbHandle;
let repo: OutboxRepo;
beforeEach(async () => {
  h = await getDb({ DATABASE_URL: 'memory://' });
  await runMigrations(h);
  repo = new OutboxRepo(h.db);
});
afterEach(async () => {
  await h.close();
});

const past = () => new Date(Date.now() - 1000);

describe('OutboxRepo', () => {
  it('enqueue then claimDue returns in_progress job, and is not re-claimed', async () => {
    const { id, inserted } = await repo.enqueue({ type: 'relay_to_telegram', payload: { a: 1 } });
    expect(inserted).toBe(true);
    const now = new Date(Date.now() + 1000);
    const jobs = await repo.claimDue(10, now);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.id).toBe(id);
    expect(jobs[0]!.state).toBe('in_progress');
    expect(await repo.claimDue(10, now)).toHaveLength(0);
  });

  it('dedups on idempotency key', async () => {
    const a = await repo.enqueue({ type: 'gb_identify', payload: {}, idempotencyKey: 'x' });
    const b = await repo.enqueue({ type: 'gb_identify', payload: {}, idempotencyKey: 'x' });
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(false);
    expect(b.id).toBe(a.id);
  });

  it('markRetry defers the job and increments attempts', async () => {
    const { id } = await repo.enqueue({ type: 'wa_send_outbound', payload: {}, nextAttemptAt: past() });
    const now = new Date();
    const [job] = await repo.claimDue(1, now);
    expect(job!.id).toBe(id);
    const future = new Date(now.getTime() + 60_000);
    await repo.markRetry(id, future, 'boom');
    expect(await repo.claimDue(10, now)).toHaveLength(0);
    const [again] = await repo.claimDue(10, new Date(future.getTime() + 1));
    expect(again!.attempts).toBe(1);
    expect(again!.lastError).toBe('boom');
  });

  it('markSucceeded and markDead set terminal states', async () => {
    const a = await repo.enqueue({ type: 'telegram_enrich', payload: {} });
    const b = await repo.enqueue({ type: 'gb_update_status', payload: {} });
    await repo.markSucceeded(a.id);
    await repo.markDead(b.id, 'fatal');
    expect(await repo.claimDue(10, new Date(Date.now() + 1000))).toHaveLength(0);
    expect((await repo.getById(a.id))!.state).toBe('succeeded');
    const dead = await repo.getById(b.id);
    expect(dead!.state).toBe('dead');
    expect(dead!.lastError).toBe('fatal');
  });

  it('reclaims an orphaned in_progress job past the visibility timeout, not a recent one', async () => {
    const r = new OutboxRepo(h.db, 60_000);
    const old = await r.enqueue({ type: 'gb_identify', payload: {} });
    const recent = await r.enqueue({ type: 'gb_update_status', payload: {} });
    const now = new Date();
    const at = (ms: number) => new Date(now.getTime() - ms).toISOString();
    await h.db.execute(sql`update outbox set state = 'in_progress', claimed_at = ${at(120_000)}::timestamptz where id = ${old.id}`);
    await h.db.execute(sql`update outbox set state = 'in_progress', claimed_at = ${at(5_000)}::timestamptz where id = ${recent.id}`);
    const jobs = await r.claimDue(10, now);
    expect(jobs.map((j) => j.id)).toEqual([old.id]);
    expect(jobs[0]!.claimedAt!.getTime()).toBe(now.getTime());
    await r.markSucceeded(old.id);
    expect((await r.getById(old.id))!.state).toBe('succeeded');
    expect((await r.getById(recent.id))!.state).toBe('in_progress'); // still owned
    expect(await r.claimDue(10, now)).toHaveLength(0); // terminal jobs are never reclaimed
  });

  it('claim SQL uses FOR UPDATE SKIP LOCKED', () => {
    expect(new PgDialect().sqlToQuery(claimQuery(new Date(), 1)).sql.toLowerCase()).toContain('for update skip locked');
  });
});
