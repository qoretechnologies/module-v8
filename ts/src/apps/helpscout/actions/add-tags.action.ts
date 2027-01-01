import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { HELPSCOUT_APP_NAME, HelpScoutError } from '../constants';
import { helpScoutApiClient } from '../helpers/constants';
import { getHelpScoutConversationAllowedValues } from '../helpers/get-conversation-allowed-values';
import { getHelpScoutTagNameAllowedValues } from '../helpers/get-tag-name-allowed-values';
import { typedId } from '../helpers/typed-id';
import { apiPath } from '../../../global/helpers/path-id';

const action = 'add_tags';

const options = {
  conversationId: {
    type: 'integer',
    required: true,
    get_allowed_values: getHelpScoutConversationAllowedValues,
    allowed_values_creatable: true,
  },
  tags: {
    type: {
      type: 'list',
      element_type: 'string',
    },
    get_element_allowed_values: getHelpScoutTagNameAllowedValues,
    element_allowed_values_creatable: true,
    required: true,
  },
} satisfies TQoreOptions;

const responseType = {
  type: 'hash',
  fields: {
    conversationId: { type: 'integer' },
    tags: { type: { type: 'list', element_type: 'string' } },
  },
} satisfies TQoreResponseType;

/** Returns the tags to add; an empty list or name would not add anything */
const checkTags = (tags: unknown): string[] => {
  if (!Array.isArray(tags) || !tags.length) {
    throw new HelpScoutError('at least one tag is required');
  }
  return tags.map((tag) => {
    if (typeof tag !== 'string' || !tag.trim()) {
      throw new HelpScoutError(
        `a tag must be a text that is not empty; got ${JSON.stringify(tag)}`
      );
    }
    return tag.trim();
  });
};

const addHelpScoutTags = QoreAppCreator.createLocalizedAction<typeof options>({
  app: HELPSCOUT_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token, conversationId, tags } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['conversationId', 'tags'],
      connectionFields: ['token'],
      ErrorClass: HelpScoutError,
    });

    try {
      const checkedConversationId = typedId(conversationId, 'conversationId');
      const added = checkTags(tags);
      const conversation = await helpScoutApiClient<{ tags?: { tag?: string }[] }>({
        token,
        path: apiPath`conversations/${checkedConversationId}`,
        method: 'GET',
      });
      if (!Array.isArray(conversation?.tags)) {
        throw new HelpScoutError('the answer of the service has no list of the current tags');
      }

      // the request replaces all tags of the conversation, so it must name the current ones too; the service has no
      // condition for it: a tag that another client adds between the two requests is lost
      const all = conversation.tags.map(({ tag }) => {
        if (!tag) {
          throw new HelpScoutError('the answer of the service has a tag without a name');
        }
        return tag;
      });
      const current = all.length;
      for (const tag of added) {
        if (!all.some((name) => name.toLowerCase() === tag.toLowerCase())) {
          all.push(tag);
        }
      }
      if (all.length > current) {
        await helpScoutApiClient({
          token,
          path: apiPath`conversations/${checkedConversationId}/tags`,
          method: 'PUT',
          body: { tags: all },
        });
      }

      return {
        conversationId: checkedConversationId,
        tags: all,
      };
    } catch (error) {
      throw new HelpScoutError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default addHelpScoutTags;
