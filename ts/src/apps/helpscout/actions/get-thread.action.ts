import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { apiPath } from '../../../global/helpers/path-id';
import { HELPSCOUT_APP_NAME, HelpScoutError } from '../constants';
import { helpScoutApiClient } from '../helpers/constants';
import { formatHelpScoutResponse } from '../helpers/format-response';
import { getHelpScoutConversationAllowedValues } from '../helpers/get-conversation-allowed-values';
import { getHelpScoutThreadAllowedValues } from '../helpers/get-thread-allowed-values';
import { typedId } from '../helpers/typed-id';
import { HelpScoutThreadResponseType } from '../response-types/conversation';

const action = 'get_thread';

const options = {
  conversationId: {
    type: 'integer',
    required: true,
    get_allowed_values: getHelpScoutConversationAllowedValues,
    allowed_values_creatable: true,
  },
  threadId: {
    type: 'integer',
    required: true,
    get_allowed_values: getHelpScoutThreadAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const responseType = HelpScoutThreadResponseType;

const getHelpScoutThread = QoreAppCreator.createLocalizedAction<typeof options>({
  app: HELPSCOUT_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token, conversationId, threadId } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['conversationId', 'threadId'],
      connectionFields: ['token'],
      ErrorClass: HelpScoutError,
    });

    try {
      const checkedConversationId = typedId(conversationId, 'conversationId');
      const checkedThreadId = typedId(threadId, 'threadId');
      const thread = await helpScoutApiClient<Record<string, any>>({
        token,
        path: apiPath`conversations/${checkedConversationId}/threads/${checkedThreadId}`,
        method: 'GET',
      });

      return formatHelpScoutResponse(thread);
    } catch (error) {
      throw new HelpScoutError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default getHelpScoutThread;
