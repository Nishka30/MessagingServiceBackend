import type { ConversationsRepo } from '../../db/conversations.repo.js';
import type { MessagesRepo } from '../../db/messages.repo.js';
import type { GuidedBoostClient } from '../../guidedboost/client.js';
import type { OutboxHandler } from '../registry.js';

export interface GbRecordOutboundDeps {
  conversations: ConversationsRepo;
  messages: MessagesRepo;
  gb: GuidedBoostClient;
  /** Explicit override (GUIDED_BOOST_AGENT_EMAIL); wins over discovery. */
  agentEmail?: string;
  /** Lazy discovery from GB (AgentIdentityResolver.getAgentEmail); must not throw. */
  resolveAgentEmail?: () => Promise<string | undefined>;
  /**
   * The primary authorized agent chat (David). The discovered/override agent email identifies THIS
   * chat only. A reply from any other authorized chat must NOT be attributed to it — see below.
   */
  agentChatId?: string;
}

export function makeGbRecordOutbound(deps: GbRecordOutboundDeps): OutboxHandler {
  return async (job) => {
    const p = job.payload as {
      messageId: string;
      outboundKey: string;
      providerMessageId?: string;
      text: string;
      status: string;
      failureReason?: string;
      replyChatId?: string;
    };
    const msg = await deps.messages.getById(p.messageId);
    if (!msg) throw new Error('gb_record_outbound: message not found');
    const convo = await deps.conversations.getById(msg.conversationId);
    // Identify hasn't resolved the GB conversation yet: throw so the outbox retries.
    if (!convo?.gbConversationId) throw new Error('gb_record_outbound: gb conversation not resolved yet');
    // The agent email (override or GB-discovered) identifies the PRIMARY agent chat only. Attribute it
    // solely when the reply came from that chat (or when the chat is unknown — back-compat/non-reply
    // flows). A reply from any other authorized chat is recorded WITHOUT an agent email rather than
    // being misattributed to the primary agent.
    const fromPrimaryAgent =
      !p.replyChatId || !deps.agentChatId || String(p.replyChatId) === String(deps.agentChatId);
    let agentEmail: string | undefined;
    if (fromPrimaryAgent) {
      agentEmail = deps.agentEmail;
      if (!agentEmail && deps.resolveAgentEmail) {
        try { agentEmail = await deps.resolveAgentEmail(); } catch { agentEmail = undefined; }
      }
    }
    const r = await deps.gb.recordOutboundMessage({
      conversationId: convo.gbConversationId,
      leadId: convo.latestGbLeadId ?? undefined,
      // GB requires a provider_message_id; a failed/blocked send has none, so use the stable outbound key.
      providerMessageId: p.providerMessageId ?? p.outboundKey,
      text: p.text,
      sentAt: new Date().toISOString(),
      status: p.status,
      agentEmail,
      idempotencyKey: `gbrec-out:${p.outboundKey}`,
    });
    await deps.messages.setGbMessageId(p.messageId, r.gbMessageId);
  };
}
