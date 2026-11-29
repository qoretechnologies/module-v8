import TelegramBot from 'node-telegram-bot-api';

export const createTelegramClient = (token: string): TelegramBot => {
  return new TelegramBot(token);
};

// node-telegram-bot-api sends URL-encoded form fields and does not stringify link_preview_options.
export const getTelegramLinkPreviewForm = (disabled?: boolean): Record<string, string> =>
  disabled == null ? {} : { link_preview_options: JSON.stringify({ is_disabled: disabled }) };
