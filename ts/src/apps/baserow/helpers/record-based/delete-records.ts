import { TQoreDeleteRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { apiPath } from '../../../../global/helpers/path-id';
import { baserowClient } from '../../client';
import { BaserowError } from '../../constants';
import { buildBaserowFilter } from './apply-where-condition';
import { getBaserowRowIds, inBaserowBatches } from './batches';
import { getBaserowTableIdByName } from './constants';

export const deleteBaserowRecords: TQoreDeleteRecordsFunction = async (context, where, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: BaserowError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new BaserowError('Table name is required');
  }

  try {
    const tableId = await getBaserowTableIdByName({ token, url, tableName });

    const filterParams: Record<string, string> = {
      user_field_names: 'true',
    };

    if (where) {
      const filterGroup = buildBaserowFilter(where);
      filterParams.filters = JSON.stringify(filterGroup);
    }

    const ids = await getBaserowRowIds({ token, url, tableId, params: filterParams });

    await inBaserowBatches(ids, 'deleted', (batch) =>
      baserowClient.post(
        apiPath`database/rows/table/${tableId}/batch-delete`,
        { items: batch },
        { token, connectionOptions: { url }, params: { user_field_names: 'true' } }
      )
    );

    return ids.length;
  } catch (error) {
    if (error instanceof BaserowError) {
      throw error;
    }
    throw new BaserowError(`Failed to delete records in table ${tableName}: ${error}`);
  }
};
