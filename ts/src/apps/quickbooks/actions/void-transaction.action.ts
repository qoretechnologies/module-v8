import { EQoreAppActionCode, IQoreAllowedValue, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { apiPath, encodePathId } from '../../../global/helpers/path-id';
import { QUICKBOOKS_APP_NAME, QuickbooksError } from '../constants';
import { createQuickbooksClient, getQuickbooksErrorMessage } from '../helpers/constants';

const VOIDABLE_TRANSACTION_TYPES = ['Invoice', 'Payment', 'SalesReceipt', 'BillPayment'] as const;

const transactionTypeAllowedValues: IQoreAllowedValue<string>[] = VOIDABLE_TRANSACTION_TYPES.map(
  (type) => ({
    value: type,
    display_name: type,
  })
);

const options = {
  transaction_type: {
    type: 'string',
    required: true,
    allowed_values: transactionTypeAllowedValues,
  },
  transaction_id: {
    type: 'string',
    required: true,
  },
} satisfies TQoreOptions;

const voidTransaction = QoreAppCreator.createLocalizedAction<typeof options>({
  app: QUICKBOOKS_APP_NAME,
  action: 'void_transaction',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, realm_id, instance_type, transaction_type, transaction_id } =
      getQoreContextRequiredValues({
        context: { ...context, opts: obj },
        connectionFields: ['token', 'realm_id', 'instance_type'],
        optionFields: ['transaction_type', 'transaction_id'],
        ErrorClass: QuickbooksError,
      });

    if (!VOIDABLE_TRANSACTION_TYPES.includes(transaction_type as (typeof VOIDABLE_TRANSACTION_TYPES)[number])) {
      throw new QuickbooksError(
        `Unsupported transaction type: ${transaction_type}. ` +
          `Supported types: ${VOIDABLE_TRANSACTION_TYPES.join(', ')}`
      );
    }

    // the transaction is read by this address and voided as it was read
    const pathId = encodePathId(transaction_id, 'transaction_id', QuickbooksError);
    const client = createQuickbooksClient({
      token,
      realm_id,
      instance_type,
    });

    let response: Record<string, unknown> | null | undefined;

    try {
      switch (transaction_type) {
        case 'Invoice': {
          const result = await client.voidInvoice(pathId);
          response = result?.Invoice as unknown as Record<string, unknown>;
          break;
        }
        case 'Payment':
        case 'SalesReceipt': {
          type TRecord = Record<string, unknown>;
          const url = apiPath`/${transaction_type.toLowerCase()}`;
          const read = await client.request<Record<string, TRecord>>(
            'get',
            { url: apiPath`/${transaction_type.toLowerCase()}/${pathId}` },
            null
          );
          const { Id, SyncToken } = read?.[transaction_type] ?? {};

          if (!Id || SyncToken === undefined || SyncToken === null) {
            throw new QuickbooksError(
              'the service answered without the ID and the version of the transaction'
            );
          }

          // these types are voided by an update with "include=void"; the client's own functions send other requests
          const result = await client.request<Record<string, TRecord>>(
            'post',
            { url, qs: { operation: 'update', include: 'void' } },
            { Id, SyncToken, sparse: true }
          );
          response = result?.[transaction_type];
          break;
        }
        default: {
          const entityName = transaction_type as 'BillPayment';
          const result = await (client as unknown as Record<string, Function>).void(
            entityName,
            pathId
          );
          response = result?.[entityName] as Record<string, unknown>;
          break;
        }
      }
    } catch (error) {
      throw new QuickbooksError(
        `Failed to void ${transaction_type}: ${getQuickbooksErrorMessage(error)}`
      );
    }

    // the request was sent, so the transaction may be voided
    if (!response) {
      throw new QuickbooksError(
        `QuickBooks did not confirm that the ${transaction_type} was voided; check it in QuickBooks before you try again`
      );
    }

    return response;
  },
  response_type: {
    type: 'hash',
    fields: {
      Id: { type: 'string' },
      SyncToken: { type: 'string' },
      domain: { type: 'string' },
      sparse: { type: 'bool' },
      TotalAmt: { type: 'number' },
      Balance: { type: 'number' },
      PrivateNote: { type: 'string' },
      MetaData: {
        type: {
          type: 'hash',
          fields: {
            CreateTime: { type: 'string' },
            LastUpdatedTime: { type: 'string' },
          },
        },
      },
      TxnDate: { type: 'string' },
      DocNumber: { type: 'string' },
      CustomerRef: {
        type: {
          type: 'hash',
          fields: {
            value: { type: 'string' },
            name: { type: 'string' },
          },
        },
      },
      Line: {
        type: {
          type: 'list',
          element_type: {
            type: 'hash',
            fields: {
              Amount: { type: 'number' },
              DetailType: { type: 'string' },
            },
          },
        },
      },
    },
  },
});

export default voidTransaction;
