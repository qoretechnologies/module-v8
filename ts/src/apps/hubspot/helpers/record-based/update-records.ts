import { QorusRequest, TQoreUpdateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { HUBSPOT_APP_NAME, HubspotError } from '../../constants';
import { buildHubspotFilter } from './apply-where-condition';
import { getHubspotCustomObjectNameToIdMap } from './constants';
import { getMatchingHubspotRecordIds } from './matching-records';
import { Debugger } from '../../../../utils/Debugger';

type THubspotBatchUpdateResponse = {
  data: {
    status: string;
    results: Array<{
      id: string;
      properties: Record<string, any>;
    }>;
  };
};

export const updateHubspotRecords: TQoreUpdateRecordsFunction = async (
  context,
  fields,
  where,
  opts
) => {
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

    let updatedCount = 0;
    const batchSize = 100;

    for (let i = 0; i < recordIds.length; i += batchSize) {
      const batchIds = recordIds.slice(i, i + batchSize);

      const inputs = batchIds.map((id) => ({
        id,
        properties: fields,
      }));

      try {
        const updateResponse = await QorusRequest.post<THubspotBatchUpdateResponse>(
          {
            path: `/crm/v3/objects/${objectId}/batch/update`,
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

        if (updateResponse?.data?.results) {
          updatedCount += updateResponse.data.results.length;
        }
      } catch (batchError) {
        Debugger.log(`Error updating batch: ${batchError.message || batchError}`);
      }
    }

    return updatedCount;
  } catch (error) {
    if (error instanceof HubspotError) {
      throw error;
    }
    throw new HubspotError(
      `Failed to update records in table ${tableName}: ${error.message || error}`
    );
  }
};
