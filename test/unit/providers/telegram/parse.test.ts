import { describe, expect, it } from 'vitest';
import { parseTelegramUpdate } from '../../../../src/providers/telegram/parse.js';

describe('parseTelegramUpdate', () => {
  it('parses a message', () => {
    expect(parseTelegramUpdate({ update_id: 1, message: { message_id: 5, chat: { id: 42 }, text: 'hi', from: { id: 7, first_name: 'Ann' } } }))
      .toEqual({ chatId: 42, messageId: 5, text: 'hi', fromId: 7, fromFirstName: 'Ann' });
  });
  it('extracts reply_to_message', () => {
    const r = parseTelegramUpdate({ update_id: 1, message: { message_id: 6, chat: { id: 42 }, text: 'x', reply_to_message: { message_id: 3 } } });
    expect(r?.replyToMessageId).toBe(3);
  });
  it('returns null for non-message updates', () => {
    expect(parseTelegramUpdate({ update_id: 1, callback_query: { id: 'a' } })).toBeNull();
    expect(parseTelegramUpdate({ update_id: 1, edited_message: { message_id: 1, chat: { id: 1 } } })).toBeNull();
  });
  it('returns null for garbage', () => {
    for (const g of [null, undefined, 'x', 1, {}, [], { message: 'x' }, { message: { message_id: 'a', chat: { id: 1 } } }, { message: { message_id: 1 } }])
      expect(parseTelegramUpdate(g)).toBeNull();
  });
});
