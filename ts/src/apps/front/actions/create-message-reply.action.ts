import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { frontClient } from '../client';
import { FRONT_APP_NAME, FrontError } from '../constants';
import { formatFrontResponse } from '../helpers/format-response';
import { getFrontChannelAllowedValues } from '../helpers/get-channel-allowed-values';
import { getFrontConversationAllowedValues } from '../helpers/get-conversation-allowed-values';
import { FrontReplyResponseType } from '../response-types/message';

const action = 'create_message_reply';

const options = {
  conversationId: {
    type: 'string',
    required: true,
    get_allowed_values: getFrontConversationAllowedValues,
  },
  body: {
    type: 'string',
    required: true,
  },
  subject: {
    type: 'string',
    required: false,
  },
  to: {
    type: { type: 'list', element_type: 'string' },
    required: false,
  },
  cc: {
    type: { type: 'list', element_type: 'string' },
    required: false,
  },
  bcc: {
    type: { type: 'list', element_type: 'string' },
    required: false,
  },
  isDraft: {
    type: 'bool',
    required: false,
    default_value: false,
  },
  channelId: {
    type: 'string',
    required: false,
    allowed_values_creatable: true,
    get_allowed_values: getFrontChannelAllowedValues,
  },
} satisfies TQoreOptions;

const responseType = FrontReplyResponseType satisfies TQoreResponseType;

const createFrontMessageReply = QoreAppCreator.createLocalizedAction<typeof options>({
  app: FRONT_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token, conversationId, body } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['conversationId', 'body'],
      connectionFields: ['token'],
      ErrorClass: FrontError,
    });

    const { subject, to, cc, bcc, isDraft, channelId } = obj || {};

    if (isDraft && !channelId) {
      throw new FrontError(
        'Nothing was sent: a reply that is saved as a draft needs the channel; choose one in "Channel"'
      );
    }

    try {
      const requestBody: Record<string, any> = {
        body,
      };

      if (subject !== undefined) requestBody.subject = subject;
      if (to !== undefined && to.length > 0) requestBody.to = to;
      if (cc !== undefined && cc.length > 0) requestBody.cc = cc;
      if (bcc !== undefined && bcc.length > 0) requestBody.bcc = bcc;
      if (channelId) requestBody.channel_id = channelId;
      // the author of the draft is the connection, and a private draft is shown to its author only
      if (isDraft) requestBody.mode = 'shared';

      const message = await frontClient.post<Record<string, any>>(
        // Front sends each message that it gets in "messages", and has no option for a draft there
        `conversations/${conversationId}/${isDraft ? 'drafts' : 'messages'}`,
        requestBody,
        { token }
      );

      // a request for a merged conversation is redirected, and then it only reads the drafts of the other one
      if (isDraft && !message.id) {
        throw new Error(
          'Front saved no draft; if the conversation was merged into another one, choose that one'
        );
      }

      return formatFrontResponse(message);
    } catch (error) {
      throw new FrontError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default createFrontMessageReply;
