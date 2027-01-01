import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, humanizeNameTitle } from '../../../global/helpers';
import { apiPath } from '../../../global/helpers/path-id';
import { baserowClient } from '../client';
import { BASEROW_APP_NAME, BaserowError } from '../constants';
import { getBaserowTableAllowedValues } from '../helpers/get-table-allowed-values';
import { getBaserowTableRowsAllowedValues } from '../helpers/get-table-row-allowed-values';
import { typedId } from '../helpers/typed-id';
import { getBaserowTableColumnsResponseType } from '../helpers/get-table-fields';

const action = 'get_table_row';

const options = {
  table: {
    type: 'number',
    required: true,
    get_allowed_values: getBaserowTableAllowedValues,
    on_change: ['refetch'],
  },
  row: {
    type: 'number',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getBaserowTableRowsAllowedValues,
    depends_on: ['table'],
  },
} satisfies TQoreOptions;

const getTableRow = QoreAppCreator.createLocalizedAction<typeof options>({
  app: BASEROW_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  api_function: async (obj, _opts, context) => {
    const { token, url, table, row } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      connectionFields: ['token', 'url'],
      optionFields: ['table', 'row'],
      ErrorClass: BaserowError,
    });

    try {
      const response = await baserowClient.get<{ id: string }>(
        apiPath`database/rows/table/${table}/${typedId(row, 'row')}`,
        { token, connectionOptions: { url } }
      );

      return response;
    } catch (error) {
      throw new BaserowError(`Failed to ${humanizeNameTitle(action)}: ${error}`);
    }
  },
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'number' },
    },
  },
  get_dynamic_response_type: getBaserowTableColumnsResponseType,
});

export default getTableRow;
