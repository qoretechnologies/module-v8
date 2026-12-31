import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { QUICKBOOKS_APP_NAME, QuickbooksError } from '../../constants';
import { createQuickbooksClient, getQuickbooksErrorMessage } from '../../helpers/constants';
import { getQuickbooksAccountIdAllowedValues } from '../../helpers/get-account-id-allowed-values';
import { typedPathId } from '../../helpers/typed-id';

const options = {
  id: {
    type: 'string',
    required: true,
    get_allowed_values: getQuickbooksAccountIdAllowedValues,
    allowed_values_creatable: true,
  },
} satisfies TQoreOptions;

const getAccount = QoreAppCreator.createLocalizedAction<typeof options>({
  app: QUICKBOOKS_APP_NAME,
  action: 'get_account',
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, realm_id, instance_type, id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'realm_id', 'instance_type'],
      optionFields: ['id'],
      ErrorClass: QuickbooksError,
    });

    const pathId = typedPathId(id, 'id');
    const client = createQuickbooksClient({
      token,
      realm_id,
      instance_type,
    });

    try {
      const response = await client.getAccount(pathId);

      return response.Account;
    } catch (error) {
      throw new QuickbooksError(`Failed to get account: ${getQuickbooksErrorMessage(error)}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      Name: { type: 'string' },
      SubAccount: { type: 'bool' },
      FullyQualifiedName: { type: 'string' },
      Active: { type: 'bool' },
      Classification: { type: 'string' },
      AccountType: { type: 'string' },
      AccountSubType: { type: 'string' },
      CurrentBalance: { type: 'number' },
      CurrentBalanceWithSubAccounts: { type: 'number' },
      CurrencyRef: {
        type: {
          type: 'hash',
          fields: {
            value: { type: 'string' },
            name: { type: 'string' },
          },
        },
      },
      domain: { type: 'string' },
      sparse: { type: 'bool' },
      Id: { type: 'string' },
      SyncToken: { type: 'string' },
      MetaData: {
        type: {
          type: 'hash',
          fields: {
            CreateTime: { type: 'string' },
            LastUpdatedTime: { type: 'string' },
          },
        },
      },
    },
  },
});

export default getAccount;
