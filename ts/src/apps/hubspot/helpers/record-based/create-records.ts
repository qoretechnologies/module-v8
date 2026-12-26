import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { HubspotError } from '../../constants';
import { sendHubspotBatches } from './batch-requests';
import { getHubspotCustomObjectNameToIdMap } from './constants';

type THubspotCreateResult = { id: string; properties: Record<string, any> };

export const createHubspotRecords: TQoreCreateRecordsFunction = async (context, records, opts) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: HubspotError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new HubspotError('Table name is required');
  }

  try {
    const tableNameToObjectIdMap = await getHubspotCustomObjectNameToIdMap(token);
    const objectId = tableNameToObjectIdMap[tableName];

    const recordsArray = mapColumnFormatToObject<Record<string, any>>(records);
    const batches = await sendHubspotBatches<THubspotCreateResult>({
      token,
      path: `/crm/v3/objects/${objectId || tableName}/batch/create`,
      table: tableName,
      action: 'created',
      inputs: recordsArray.map((row) => ({ properties: row })),
      isResult: ({ id }) => !!id,
    });

    const results = batches.flatMap((batch) => batch.results);
    if (!results.length) {
      throw new HubspotError(`No record was created in table ${tableName}`);
    }

    const createdRowsProperties = results.map((row) => ({
      id: row.id,
      ...row.properties,
    }));

    return mapObjectToColumnFormat(createdRowsProperties);
  } catch (error) {
    if (error instanceof HubspotError) {
      throw error;
    }
    throw new HubspotError(
      `Failed to create records in table ${tableName}: ${error.message || error}`
    );
  }
};
