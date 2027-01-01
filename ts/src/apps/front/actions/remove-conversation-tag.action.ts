import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { frontClient } from '../client';
import { FRONT_APP_NAME, FrontError } from '../constants';
import { getFrontConversationAllowedValues } from '../helpers/get-conversation-allowed-values';
import { getFrontTagAllowedValues } from '../helpers/get-tag-allowed-values';
import { apiPath } from '../../../global/helpers/path-id';
import { typedId } from '../helpers/typed-id';

const action = 'remove_conversation_tag';

const options = {
  conversationId: {
    type: 'string',
    required: true,
    get_allowed_values: getFrontConversationAllowedValues,
    allowed_values_creatable: true,
  },
  tagIds: {
    type: { type: 'list', element_type: 'string' },
    required: true,
    get_element_allowed_values: getFrontTagAllowedValues,
    element_allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const responseType = {
  type: 'hash',
  fields: {
    success: { type: 'bool' },
    conversationId: { type: 'string' },
    tagIds: { type: { type: 'list', element_type: 'string' } },
  },
} satisfies TQoreResponseType;

const removeFrontConversationTag = QoreAppCreator.createLocalizedAction<typeof options>({
  app: FRONT_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token, conversationId, tagIds } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['conversationId', 'tagIds'],
      connectionFields: ['token'],
      ErrorClass: FrontError,
    });

    try {
      await frontClient.delete(
        apiPath`conversations/${typedId(conversationId, 'conversationId')}/tags`,
        {
          token,
          body: { tag_ids: tagIds.map((id: string) => typedId(id, 'tagIds')) },
        }
      );

      return {
        success: true,
        conversationId,
        tagIds,
      };
    } catch (error) {
      throw new FrontError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default removeFrontConversationTag;
