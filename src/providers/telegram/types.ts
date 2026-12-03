export type TelegramInbound = {
  chatId: number;
  messageId: number;
  text?: string;
  replyToMessageId?: number;
  fromId?: number;
  fromFirstName?: string;
};
