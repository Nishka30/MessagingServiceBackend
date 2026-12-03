export const MAX_DELAY_MS = 300_000;

/** Exponential backoff with jitter: delay = min(base * 2^attempts, cap) * U[0.5, 1.0]. */
export function nextAttemptAt(attempts: number, baseMs: number, now: Date = new Date()): Date {
  const exp = Math.min(baseMs * 2 ** Math.max(0, attempts), MAX_DELAY_MS);
  const delay = Math.max(1, Math.round(exp * (0.5 + Math.random() * 0.5)));
  return new Date(now.getTime() + delay);
}
