import type { MediaRef } from '../providers/provider.types.js';

export function describeMedia(ref: MediaRef): string {
  return `📎 media received (${ref.type}) — not yet downloaded`;
}
