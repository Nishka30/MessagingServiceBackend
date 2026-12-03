/** Meta's free-form customer-service window: open iff the guest wrote within the last `hours`. */
export function isWindowValid(lastInboundAt: Date | null, now: Date, hours = 24): boolean {
  if (!lastInboundAt) return false;
  return now.getTime() - lastInboundAt.getTime() < hours * 3_600_000;
}
