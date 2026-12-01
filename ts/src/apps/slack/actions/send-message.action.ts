import { messageFormats } from '../../../global/models/message-formats';
import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { slackBlocksOption, slackUnfurlOptions, validateSlackMessageBlocks } from '../helpers/message-blocks';
import { slackClient } from '../client';
import { SLACK_APP_NAME, SlackError } from '../constants';
import {
  getSlackChannelsAllowedValues,
  processMessageTimestamp,
  SLACK_CREATE_CHANNEL_METADATA,
} from '../helpers';
import { SlackSendMessageResponseType } from '../response-types';

const action = 'send_message';

const options = {
  channel: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getSlackChannelsAllowedValues,
    metadata: SLACK_CREATE_CHANNEL_METADATA,
  },
  text: {
    metadata: { message_role: 'text' },
    type: 'string',
    required: true,
  },
  username: {
    type: 'string',
    required: false,
  },
  iconUrl: {
    type: 'string',
    required: false,
  },
  threadTs: {
    type: 'string',
    required: false,
  },
  blocks: {
    ...slackBlocksOption,
    metadata: { ...slackBlocksOption.metadata, message_role: 'native' },
  },
  ...slackUnfurlOptions,
} satisfies TQoreOptions;

const SendMessage = QoreAppCreator.createLocalizedAction<typeof options>({
  app: SLACK_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  ...messageFormats({
    default: {
      plain: { content: 'text' },
      blocks: {
        content: 'blocks',
        native: 'slack-block-kit',
        native_type: 'list',
        fallback: 'text',
        plain_alternative: true,
      },
    },
  }),
  options,
  response_type: SlackSendMessageResponseType,
  api_function: async (obj, _opts, context) => {
    const { token, channel, text } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['channel', 'text'],
      connectionFields: ['token'],
      ErrorClass: SlackError,
    });

    const username = obj?.username;
    const iconUrl = obj?.iconUrl;
    const threadTs = obj?.threadTs ? processMessageTimestamp(obj.threadTs) : undefined;
    const blocks = obj?.blocks;
    validateSlackMessageBlocks(blocks, text);

    try {
      const body: Record<string, any> = {
        channel,
        text,
      };

      if (username) body.username = username;
      if (iconUrl) body.icon_url = iconUrl;
      if (threadTs) body.thread_ts = threadTs;
      if (blocks) body.blocks = blocks;
      if (obj?.unfurl_links != null) body.unfurl_links = obj.unfurl_links;
      if (obj?.unfurl_media != null) body.unfurl_media = obj.unfurl_media;

      const result = await slackClient.post<{ ok: boolean; channel: string; ts: string; message: any }>(
        'chat.postMessage',
        body,
        { token }
      );

      return result;
    } catch (error) {
      throw new SlackError(`Failed to send message: ${error.message || error}`);
    }
  },
});

export default SendMessage;
