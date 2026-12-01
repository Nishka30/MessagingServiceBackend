import { eq, sql, type SQL } from 'drizzle-orm';
import { getCorrelationId } from '../logging/request-context.js';
import type { Db } from '../db/client.js';
import { outbox, type OutboxType } from '../db/schema.js';

export type { OutboxType };
export type OutboxJob = typeof outbox.$inferSelect;

export interface EnqueueInput {
  type: OutboxType;
  payload: unknown;
  idempotencyKey?: string;
  nextAttemptAt?: Date;
}

/** Atomic claim: lock due rows (other claimers skip them) and flip them to in_progress. */
export const DEFAULT_VISIBILITY_TIMEOUT_MS = 120_000;

/**
 * Atomic claim: lock due rows (other claimers skip them) and flip them to in_progress.
 * Also reclaims in_progress jobs whose claim is older than the visibility timeout (crashed/killed worker).
 */
export function claimQuery(now: Date, limit: number, visibilityTimeoutMs: number = DEFAULT_VISIBILITY_TIMEOUT_MS): SQL {
  const staleBefore = new Date(now.getTime() - visibilityTimeoutMs);
  return sql`update outbox set state = 'in_progress', claimed_at = ${now.toISOString()}::timestamptz, updated_at = now()
    where id in (
      select id from outbox
      where (state = 'pending' and next_attempt_at <= ${now.toISOString()}::timestamptz)
         or (state = 'in_progress' and claimed_at < ${staleBefore.toISOString()}::timestamptz)
      order by next_attempt_at
      for update skip locked
      limit ${limit}
    )
    returning *`;
}

type RawOutboxRow = {
  id: string;
  type: OutboxType;
  payload: unknown;
  idempotency_key: string | null;
  state: OutboxJob['state'];
  attempts: number;
  next_attempt_at: string | Date;
  last_error: string | null;
  claimed_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

const d = (v: string | Date) => (v instanceof Date ? v : new Date(v));

export class OutboxRepo {
  constructor(
    private readonly db: Db,
    private readonly visibilityTimeoutMs: number = DEFAULT_VISIBILITY_TIMEOUT_MS,
  ) {}

  async enqueue(job: EnqueueInput, exec: Db = this.db): Promise<{ id: string; inserted: boolean }> {
    // Thread the ambient correlation id through the payload so the worker can log it.
    const cid = getCorrelationId();
    const raw = job.payload ?? {};
    const payload =
      cid && typeof raw === 'object' && !Array.isArray(raw) && !('correlationId' in raw)
        ? { ...(raw as object), correlationId: cid }
        : raw;
    const values = {
      type: job.type,
      payload,
      idempotencyKey: job.idempotencyKey ?? null,
      ...(job.nextAttemptAt ? { nextAttemptAt: job.nextAttemptAt } : {}),
    };
    if (job.idempotencyKey) {
      const rows = await exec
        .insert(outbox)
        .values(values)
        .onConflictDoNothing({ target: outbox.idempotencyKey })
        .returning({ id: outbox.id });
      if (rows[0]) return { id: rows[0].id, inserted: true };
      const [existing] = await exec
        .select({ id: outbox.id })
        .from(outbox)
        .where(eq(outbox.idempotencyKey, job.idempotencyKey));
      return { id: existing!.id, inserted: false };
    }
    const [row] = await exec.insert(outbox).values(values).returning({ id: outbox.id });
    return { id: row!.id, inserted: true };
  }

  async claimDue(limit: number, now: Date = new Date()): Promise<OutboxJob[]> {
    const res = (await this.db.execute(claimQuery(now, limit, this.visibilityTimeoutMs))) as unknown as { rows: RawOutboxRow[] };
    return res.rows.map((r) => ({
      id: r.id,
      type: r.type,
      payload: r.payload,
      idempotencyKey: r.idempotency_key,
      state: r.state,
      attempts: r.attempts,
      nextAttemptAt: d(r.next_attempt_at),
      lastError: r.last_error,
      claimedAt: r.claimed_at ? d(r.claimed_at) : null,
      createdAt: d(r.created_at),
      updatedAt: d(r.updated_at),
    }));
  }

  async getById(id: string): Promise<OutboxJob | undefined> {
    const [row] = await this.db.select().from(outbox).where(eq(outbox.id, id));
    return row;
  }

  async markSucceeded(id: string): Promise<void> {
    await this.db
      .update(outbox)
      .set({ state: 'succeeded', updatedAt: new Date() })
      .where(eq(outbox.id, id));
  }

  async markRetry(id: string, nextAttemptAt: Date, lastError: string): Promise<void> {
    await this.db
      .update(outbox)
      .set({
        state: 'pending',
        attempts: sql`${outbox.attempts} + 1`,
        nextAttemptAt,
        lastError,
        updatedAt: new Date(),
      })
      .where(eq(outbox.id, id));
  }

  async markDead(id: string, lastError: string): Promise<void> {
    await this.db
      .update(outbox)
      .set({ state: 'dead', attempts: sql`${outbox.attempts} + 1`, lastError, updatedAt: new Date() })
      .where(eq(outbox.id, id));
  }
}
