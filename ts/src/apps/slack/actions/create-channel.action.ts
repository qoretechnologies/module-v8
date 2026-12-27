import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { slackClient } from '../client';
import { SLACK_APP_NAME, SlackError } from '../constants';
import { invalidateSlackAllowedValues } from '../helpers';
import { SlackCreateChannelResponseType } from '../response-types';
import { getGivenOption } from '../../../global/helpers/given-option';

const action = 'create_channel';

const options = {
  channelName: {
    type: 'string',
    required: true,
  },
  isPrivate: {
    type: 'bool',
    required: false,
    default_value: false,
  },
} satisfies TQoreOptions;

const CreateChannel = QoreAppCreator.createLocalizedAction<typeof options>({
  app: SLACK_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: SlackCreateChannelResponseType,
  api_function: async (obj, _opts, context) => {
    const { token, channelName } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['channelName'],
      connectionFields: ['token'],
      ErrorClass: SlackError,
    });

    const isPrivate =
      getGivenOption(obj, 'isPrivate', 'create a public channel', SlackError) ?? false;

    try {
      const result = await slackClient.post<{ ok: boolean; channel: any }>(
        'conversations.create',
        {
          name: channelName,
          is_private: isPrivate,
        },
        { token }
      );

      // the channel options offer to create a channel with this action: the next lookup has to include it
      invalidateSlackAllowedValues('channels', token);

      return result;
    } catch (error) {
      throw new SlackError(`Failed to create channel: ${error.message || error}`);
    }
  },
});

export default CreateChannel;
