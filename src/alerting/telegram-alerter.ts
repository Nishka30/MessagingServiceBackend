import type { Logger } from 'pino';

export interface TelegramSender {
  send(chatId: string, text: string): Promise<unknown>;
}

/** Sends alerts DIRECTLY via the Telegram provider (never via the outbox). */
export class TelegramAlerter {
  constructor(
    private readonly provider: TelegramSender | undefined,
    private readonly chatId: string | undefined,
    private readonly logger?: Logger,
  ) {}

  async alert(text: string): Promise<void> {
    if (!this.provider || !this.chatId) {
      this.logger?.warn({ text }, 'alert not delivered: telegram not configured');
      return;
    }
    await this.provider.send(this.chatId, text);
  }
}
