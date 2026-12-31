import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { apiPath } from '../../../../global/helpers/path-id';
import { baserowClient } from '../../client';
import { BaserowError } from '../../constants';
import { inBaserowBatches } from './batches';
import { getBaserowTableIdByName } from './constants';

export const createBaserowRecords: TQoreCreateRecordsFunction = async (
  context,
  records,
  options
) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: BaserowError,
  });

  const table = options?.table;

  if (!table) {
    throw new BaserowError('Table name is required to create records.');
  }

  try {
    const tableId = await getBaserowTableIdByName({ token, url, tableName: table });
    const items = mapColumnFormatToObject(records);

    const created = await inBaserowBatches(items, 'created', (batch) =>
      baserowClient.post<{ items: Record<string, any>[] }>(
        apiPath`database/rows/table/${tableId}/batch`,
        { items: batch },
        { token, connectionOptions: { url }, params: { user_field_names: 'true' } }
      )
    );

    return mapObjectToColumnFormat(created.flatMap((answer) => answer.items));
  } catch (error) {
    if (error instanceof BaserowError) {
      throw error;
    }

    throw new BaserowError(`Failed to create records: ${error}`);
  }
};
