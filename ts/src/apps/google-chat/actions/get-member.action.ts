import { chat_v1 } from '@googleapis/chat';
import {
  EQoreAppActionCode,
  QoreAppCreator,
  QorusRequest,
  TQoreOptions,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { GOOGLE_CHAT_APP_NAME, GoogleChatError } from '../constants';
import { getGoogleChatSpaceIdAllowedValues } from '../helpers/get-space-id-allowed-values';
import { getGoogleChatMemberIdAllowedValues } from '../helpers/get-member-id-allowed-values';
import { memberPath } from '../helpers/typed-id';

const options = {
  spaceId: {
    required: false,
    preselected: true,
    type: 'string',
    allowed_values_creatable: true,
    get_allowed_values: getGoogleChatSpaceIdAllowedValues,
    on_change: ['refetch'],
  },
  memberId: {
    required: true,
    type: 'string',
    allowed_values_creatable: true,
    get_allowed_values: getGoogleChatMemberIdAllowedValues,
  },
} satisfies TQoreOptions;

const listMembers = QoreAppCreator.createLocalizedAction<typeof options>({
  app: GOOGLE_CHAT_APP_NAME,
  action: 'get_member',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, memberId } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['memberId'],
      ErrorClass: GoogleChatError,
    });
    const path = memberPath(memberId, 'memberId');

    try {
      const response = await QorusRequest.get<{ data: chat_v1.Schema$Membership }>(
        {
          path,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
        { endpointId: GOOGLE_CHAT_APP_NAME, url: 'https://chat.googleapis.com' }
      );

      return response?.data;
    } catch (error) {
      throw new GoogleChatError(`Failed to get the member: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      name: { type: 'string' },
      state: { type: 'string' },
      createTime: { type: 'string' },
      role: { type: 'string' },
      member: {
        type: {
          type: 'hash',
          fields: {
            name: { type: 'string' },
            type: { type: 'string' },
          },
        },
      },
    },
  },
});

export default listMembers;
