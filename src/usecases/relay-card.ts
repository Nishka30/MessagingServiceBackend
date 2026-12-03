import { describeMedia } from '../domain/media.js';
import type { MediaRef } from '../providers/provider.types.js';

export interface RelayCardInput {
  conversationId: string;
  phone: string;
  text?: string | null;
  media?: MediaRef | null;
  guestFirstName?: string;
  trip?: string;
  leadOwner?: string;
}

export function formatRelayCard(i: RelayCardInput): string {
  const body = i.media ? [i.text, describeMedia(i.media)].filter(Boolean).join('\n') : (i.text ?? '');
  return [
    `🆕 ${i.guestFirstName || 'Guest'} — ${i.trip || 'pending'}`,
    `📞 ${i.phone}`,
    `👤 ${i.leadOwner || 'unassigned'}`,
    '',
    body,
    '',
    `#conv:${i.conversationId}`,
  ].join('\n');
}
