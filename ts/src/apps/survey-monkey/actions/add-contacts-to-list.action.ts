import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { SURVEY_MONKEY_APP_NAME, SurveyMonkeyError } from '../constants';
import { surveyMonkeyClient } from '../helpers/constants';
import { getSurveyMonkeyContactAllowedValues } from '../helpers/get-contact-allowed-values';
import { getSurveyMonkeyContactListAllowedValues } from '../helpers/get-contact-list-allowed-values';
import { SurveyMonkeyBulkContactResponseType } from '../response-types';
import { apiPath } from '../../../global/helpers/path-id';
import { typedId } from '../helpers/typed-id';

const action = 'add_contacts_to_list';

const options = {
  contact_list_id: {
    type: 'string',
    required: true,
    preselected: true,
    get_allowed_values: getSurveyMonkeyContactListAllowedValues,
    allowed_values_creatable: true,
  },
  contact_ids: {
    type: { type: 'list', element_type: 'string' },
    required: true,
    preselected: true,
    get_element_allowed_values: getSurveyMonkeyContactAllowedValues,
    element_allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const addContactsToSurveyMonkeyList = QoreAppCreator.createLocalizedAction<typeof options>({
  app: SURVEY_MONKEY_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: SurveyMonkeyBulkContactResponseType,
  api_function: async (obj, _opts, context) => {
    const { token, contact_list_id, contact_ids } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['contact_list_id', 'contact_ids'],
      ErrorClass: SurveyMonkeyError,
    });

    try {
      const result = await surveyMonkeyClient.post(
        apiPath`contact_lists/${typedId(contact_list_id, 'contact_list_id')}/contacts/bulk`,
        {
          contact_ids: contact_ids.map((id: string) =>
            typedId(id, 'contact_ids')
          ),
        },
        { token }
      );

      return result;
    } catch (error: any) {
      throw new SurveyMonkeyError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
});

export default addContactsToSurveyMonkeyList;
