import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { QUICKBOOKS_APP_NAME, QuickbooksError } from '../../constants';
import { createQuickbooksClient, getQuickbooksErrorMessage } from '../../helpers/constants';
import { getQuickbooksInvoiceIdAllowedValues } from '../../helpers/get-invoice-id-allowed-values';
import { typedId, typedPathId } from '../../helpers/typed-id';

const options = {
  id: {
    type: 'string',
    required: true,
    get_allowed_values: getQuickbooksInvoiceIdAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const deleteInvoice = QoreAppCreator.createLocalizedAction<typeof options>({
  app: QUICKBOOKS_APP_NAME,
  action: 'delete_invoice',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, realm_id, instance_type, id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'realm_id', 'instance_type'],
      optionFields: ['id'],
      ErrorClass: QuickbooksError,
    });

    const checkedId = typedId(id, 'id');
    const pathId = typedPathId(id, 'id');
    const client = createQuickbooksClient({
      token,
      realm_id,
      instance_type,
    });

    try {
      const invoice = await client.getInvoice(pathId);

      const response = await client.deleteInvoice({
        Id: checkedId,
        SyncToken: invoice.Invoice.SyncToken,
      });

      return response.Invoice;
    } catch (error) {
      throw new QuickbooksError(`Failed to delete invoice: ${getQuickbooksErrorMessage(error)}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      Id: { type: 'string' },
      domain: { type: 'string' },
      status: { type: 'string' },
    },
  },
});

export default deleteInvoice;
