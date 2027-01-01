import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { apiPath } from '../../../global/helpers/path-id';
import { HELPSCOUT_APP_NAME, HelpScoutError } from '../constants';
import { fetchHelpScoutPaginatedRecords } from '../helpers/constants';
import { getHelpScoutMailboxAllowedValues } from '../helpers/get-mailbox-allowed-values';
import { typedId } from '../helpers/typed-id';

const action = 'list_saved_replies';

const options = {
  mailboxId: {
    type: 'integer',
    required: true,
    get_allowed_values: getHelpScoutMailboxAllowedValues,
    allowed_values_creatable: true,
  },
  limit: {
    type: 'integer',
    required: false,
    default_value: 50,
  },
} satisfies TQoreOptions;

const HelpScoutSavedReplyResponseType = {
  type: 'hash',
  fields: {
    id: { type: 'integer' },
    name: { type: 'string' },
    preview: { type: 'string' },
    chatPreview: { type: 'string' },
  },
} satisfies TQoreResponseType;

const responseType = {
  type: 'list',
  element_type: HelpScoutSavedReplyResponseType,
} satisfies TQoreResponseType;

const listHelpScoutSavedReplies = QoreAppCreator.createLocalizedAction<typeof options>({
  app: HELPSCOUT_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: responseType,
  api_function: async (obj, _opts, context) => {
    const { token, mailboxId } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['mailboxId'],
      connectionFields: ['token'],
      ErrorClass: HelpScoutError,
    });

    const { limit } = obj || {};

    try {
      const checkedMailboxId = typedId(mailboxId, 'mailboxId');
      return await fetchHelpScoutPaginatedRecords({
        token,
        path: apiPath`mailboxes/${checkedMailboxId}/saved-replies`,
        method: 'GET',
        object: 'savedReplies',
        maxResults: limit || 50,
      });
    } catch (error) {
      throw new HelpScoutError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default listHelpScoutSavedReplies;
