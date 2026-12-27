import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { TELEGRAM_APP_NAME, TelegramError } from '../constants';
import { createTelegramClient } from '../helpers/constants';
import { GetTelegramRecentChatsAllowedValues } from '../helpers/get-recent-chats-allowed-values';
import { getGivenOption } from '../../../global/helpers/given-option';

const action = 'unpin_chat_message';

const options = {
  chat: {
    required: true,
    get_allowed_values: GetTelegramRecentChatsAllowedValues,
    allowed_values_creatable: true,
    type: 'number',
  },
  message_id: {
    required: false,
    type: 'integer',
  },
} satisfies TQoreOptions;

const unpinChatMessage = QoreAppCreator.createLocalizedAction<typeof options>({
  app: TELEGRAM_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, chat } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['chat'],
      ErrorClass: TelegramError,
    });

    const client = createTelegramClient(token);

    // without an ID, all messages are unpinned
    const message_id = getGivenOption(
      obj,
      'message_id',
      'unpin all messages',
      TelegramError,
      'a message ID'
    );
    if (message_id !== undefined && !(Number(message_id) > 0)) {
      throw new TelegramError(`The option "message_id" is not the ID of a message: ${message_id}`);
    }

    try {
      let response;

      if (message_id) {
        response = await client.unpinChatMessage(chat, { message_id });
      } else {
        response = await client.unpinAllChatMessages(chat);
      }

      return {
        success: response,
        chat_id: chat,
        message_id: message_id || null,
        unpinned: true,
        all_messages: !message_id,
      };
    } catch (error) {
      throw new TelegramError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      success: { type: 'bool' },
      chat_id: { type: 'number' },
      message_id: { type: 'integer' },
      unpinned: { type: 'bool' },
      all_messages: { type: 'bool' },
    },
  },
});

export default unpinChatMessage;
