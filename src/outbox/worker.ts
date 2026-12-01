import type { Logger } from 'pino';
import type { OutboxJob, OutboxRepo } from './repo.js';
import type { HandlerRegistry } from './registry.js';
import { nextAttemptAt } from './backoff.js';

export interface OutboxWorkerOptions {
  repo: OutboxRepo;
  registry: HandlerRegistry;
  alerter: { alert(text: string): Promise<void> };
  logger: Logger;
  maxAttempts: number;
  backoffBaseMs: number;
  pollIntervalMs: number;
  batchSize?: number;
}

export class OutboxWorker {
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<number> | undefined;
  private stopped = true;

  constructor(private readonly o: OutboxWorkerOptions) {}

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => {
      if (this.stopped || this.inFlight) return; // no overlapping passes
      this.inFlight = this.runOnce()
        .catch((err) => {
          this.o.logger.error({ err }, 'outbox pass failed');
          return 0;
        })
        .finally(() => {
          this.inFlight = undefined;
        });
    }, this.o.pollIntervalMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.inFlight;
  }

  async runOnce(now: Date = new Date()): Promise<number> {
    const jobs = await this.o.repo.claimDue(this.o.batchSize ?? 20, now);
    for (const job of jobs) {
      try {
        await this.process(job, now);
      } catch (err) {
        this.o.logger.error({ err, jobId: job.id }, 'outbox job bookkeeping failed');
      }
    }
    return jobs.length;
  }

  private async process(job: OutboxJob, now: Date): Promise<void> {
    const { repo, registry, logger } = this.o;
    const handler = registry.get(job.type);
    if (!handler) {
      logger.error({ jobId: job.id, type: job.type }, 'no handler for outbox job type; dead-lettering');
      await repo.markDead(job.id, `no handler for type ${job.type}`);
      return;
    }
    try {
      await handler(job);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const attempts = job.attempts + 1;
      if (attempts >= this.o.maxAttempts) {
        await repo.markDead(job.id, msg);
        logger.error({ jobId: job.id, type: job.type, attempts }, 'outbox job dead-lettered');
        try {
          await this.o.alerter.alert(
            `Outbox job dead-lettered: ${job.type} (${job.id}) after ${attempts} attempts: ${msg}`,
          );
        } catch (aerr) {
          logger.error({ err: aerr, jobId: job.id }, 'dead-letter alert failed');
        }
      } else {
        await repo.markRetry(job.id, nextAttemptAt(attempts, this.o.backoffBaseMs, now), msg);
        logger.warn({ jobId: job.id, type: job.type, attempts }, 'outbox job failed; retry scheduled');
      }
      return;
    }
    await repo.markSucceeded(job.id);
  }
}
