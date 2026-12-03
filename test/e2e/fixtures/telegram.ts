export const TG_SECRET = 'e2e-tg-secret';
export const AGENT_CHAT = -1001234;

/** Real-shaped Telegram update: an agent replying to a relayed card. */
export function telegramReply(opts: {
  updateId: number;
  messageId: number;
  replyToMessageId: number;
  text: string;
  chatId?: number;
}) {
  const chatId = opts.chatId ?? AGENT_CHAT;
  return {
    update_id: opts.updateId,
    message: {
      message_id: opts.messageId,
      from: { id: 42, is_bot: false, first_name: 'Agent' },
      chat: { id: chatId, type: 'supergroup', title: 'Agents' },
      date: Math.floor(Date.now() / 1000),
      text: opts.text,
      reply_to_message: { message_id: opts.replyToMessageId, chat: { id: chatId, type: 'supergroup' } },
    },
  };
}
