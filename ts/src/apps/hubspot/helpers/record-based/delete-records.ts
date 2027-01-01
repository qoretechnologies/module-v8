import { QorusRequest, TQoreDeleteRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { Debugger } from '../../../../utils/Debugger';
import { HUBSPOT_APP_NAME, HubspotError } from '../../constants';
import { buildHubspotFilter } from './apply-where-condition';
import { getHubspotCustomObjectNameToIdMap } from './constants';
import { getMatchingHubspotRecordIds } from './matching-records';

export const deleteHubspotRecords: TQoreDeleteRecordsFunction = async (context, where, opts) => {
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
    const objectId = tableNameToObjectIdMap[tableName] || tableName;

    const filterGroups = where ? buildHubspotFilter(where) : [];

    // every matching record is known before the first one is changed
    const recordIds = await getMatchingHubspotRecordIds({ token, objectId, filterGroups });

    if (recordIds.length === 0) {
      return 0;
    }

    let deletedCount = 0;
    const batchSize = 100;

    for (let i = 0; i < recordIds.length; i += batchSize) {
      const batchIds = recordIds.slice(i, i + batchSize);

      const inputs = batchIds.map((id) => ({
        id,
      }));

      try {
        await QorusRequest.post(
          {
            path: `/crm/v3/objects/${objectId}/batch/archive`,
            headers: {
              Authorization: `Bearer ${token}`,
            },
            data: { inputs },
          },
          {
            endpointId: HUBSPOT_APP_NAME,
            url: 'https://api.hubapi.com',
          }
        );

        deletedCount += batchIds.length;
      } catch (batchError) {
        Debugger.log(`Error deleting batch: ${batchError.message || batchError}`);
      }
    }

    return deletedCount;
  } catch (error) {
    if (error instanceof HubspotError) {
      throw error;
    }
    throw new HubspotError(
      `Failed to delete records in table ${tableName}: ${error.message || error}`
    );
  }
};
