import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooLeadIdAllowedValues } from '../helpers/get-lead-allowed-values';
import { getOdooId } from '../helpers/supply-chain';

const options = {
  lead_id: {
    type: 'number',
    required: true,
    get_allowed_values: getOdooLeadIdAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const deleteLead = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'delete_lead',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { lead_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['lead_id'],
      ErrorClass: OdooError,
    });
    const id = getOdooId(lead_id, 'lead_id');
    const connection = getOdooConnection(context);

    try {
      const client = await createOdooClient(connection);

      const result = await client.delete('crm.lead', id);

      return {
        success: result,
        lead_id,
      };
    } catch (error) {
      throw new OdooError(`Failed to delete lead: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      success: { type: 'bool' },
      lead_id: { type: 'number' },
    },
  } satisfies TQoreResponseType,
});

export default deleteLead;
