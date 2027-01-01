import {
  EQoreAppActionCode,
  QoreAppCreator,
  TQoreOptions,
  TQoreResponseType,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ODOO_APP_NAME, OdooError } from '../constants';
import { createOdooClient, getOdooConnection } from '../helpers/constants';
import { getOdooPartnerAllowedValues } from '../helpers/get-partner-allowed-values';
import { getOdooId } from '../helpers/supply-chain';

const options = {
  partner_id: {
    type: 'number',
    required: true,
    get_allowed_values: getOdooPartnerAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const deletePartner = QoreAppCreator.createLocalizedAction<typeof options>({
  app: ODOO_APP_NAME,
  action: 'delete_partner',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { partner_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['partner_id'],
      ErrorClass: OdooError,
    });
    const id = getOdooId(partner_id, 'partner_id');
    const connection = getOdooConnection(context);

    try {
      const client = await createOdooClient(connection);

      const result = await client.delete('res.partner', id);

      return {
        success: result,
        partner_id,
      };
    } catch (error) {
      throw new OdooError(`Failed to delete partner: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      success: { type: 'bool' },
      partner_id: { type: 'number' },
    },
  } satisfies TQoreResponseType,
});

export default deletePartner;
