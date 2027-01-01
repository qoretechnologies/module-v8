import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { COPPER_CRM_APP_NAME, CopperCrmError } from '../constants';
import { apiPath } from '../../../global/helpers/path-id';
import { copperCrmApiClient } from '../helpers/constants';
import { getCopperCrmCompanyAllowedValues } from '../helpers/get-company-allowed-values';
import { typedId } from '../helpers/typed-id';

const action = 'delete_company';

const options = {
  company_id: {
    type: 'number',
    required: true,
    get_allowed_values: getCopperCrmCompanyAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

type TDeleteCompanyResponse = {
  id: string;
  is_deleted: boolean;
};

const DeleteCompany = QoreAppCreator.createLocalizedAction<typeof options>({
  app: COPPER_CRM_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, company_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token'],
      optionFields: ['company_id'],
      ErrorClass: CopperCrmError,
    });

    try {
      const response = await copperCrmApiClient<TDeleteCompanyResponse>({
        path: apiPath`companies/${typedId(company_id, 'company_id')}`,
        method: 'DELETE',
        token,
      });

      return response;
    } catch (error) {
      if (error instanceof CopperCrmError) {
        throw error;
      }

      throw new CopperCrmError(`Failed to ${humanizeNameTitle(action)}: ${error.message || error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      id: {
        type: 'string',
      },
      is_deleted: {
        type: 'bool',
      },
    },
  },
});

export default DeleteCompany;
