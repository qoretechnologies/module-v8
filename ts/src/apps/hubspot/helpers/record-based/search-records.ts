import {
  IQoreTypeObjectNonList,
  QorusRequest,
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { HUBSPOT_APP_NAME, HubspotError } from '../../constants';
import { buildHubspotFilter } from './apply-where-condition';
import { getHubspotCustomObjectNameToIdMap } from './constants';
import { getHubspotRecordType } from './get-record-type';

type THubspotSearchResponse = {
  data: {
    results: Array<{
      id: string;
      properties: Record<string, any>;
      createdAt: string;
      updatedAt: string;
      archived: boolean;
    }>;
    paging?: {
      next?: {
        after: string;
      };
    };
  };
};

/** The number of records that a page has at most */
const MAX_PAGE_SIZE = 100;

export const searchHubspotRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token'],
    ErrorClass: HubspotError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new HubspotError('Table name is required in opts.table');
  }

  try {
    const tableNameToObjectIdMap = await getHubspotCustomObjectNameToIdMap(token);
    const objectId = tableNameToObjectIdMap[tableName] || tableName;

    const filterGroups = where ? buildHubspotFilter(where) : [];

    const sorts: Array<{ propertyName: string; direction: 'ASCENDING' | 'DESCENDING' }> = [];
    const orderBy = opts.orderBy as { column: string; ascending?: boolean };

    if (orderBy) {
      sorts.push({
        propertyName: orderBy.column,
        direction: orderBy.ascending !== false ? 'ASCENDING' : 'DESCENDING',
      });
    }

    const recordType = (await getHubspotRecordType(ctx, tableName)) as IQoreTypeObjectNonList;
    const properties = recordType?.fields ? Object.keys(recordType.fields) : [];

    const limit = (opts.limit as number | undefined) ?? Infinity;
    let after: string | undefined;
    // the positions that the pages have given
    const seen = new Set<string>();
    let hasMore = true;
    // records that are read but not asked for yet
    let buffer: Record<string, any>[] = [];
    let recordsReturned = 0;
    let isReading = false;
    let isGivenUp = false;

    const readPage = async (size: number) => {
      const requestBody: Record<string, any> = {
        limit: size,
      };

      if (filterGroups.length > 0) {
        requestBody.filterGroups = filterGroups;
      }

      if (sorts.length > 0) {
        requestBody.sorts = sorts;
      }

      if (after) {
        requestBody.after = after;
      }

      if (properties.length > 0) {
        requestBody.properties = properties.filter((prop) => prop !== 'id');
      }

      const response = await QorusRequest.post<THubspotSearchResponse>(
        {
          path: `/crm/v3/objects/${objectId}/search`,
          headers: {
            Authorization: `Bearer ${token}`,
          },
          data: requestBody,
        },
        {
          endpointId: HUBSPOT_APP_NAME,
          url: 'https://api.hubapi.com',
        }
      );

      const results = response?.data?.results;
      const next = response?.data?.paging?.next?.after || undefined;

      if (!Array.isArray(results)) {
        throw new HubspotError('The answer has no list of records');
      }

      if (next && seen.has(next)) {
        throw new HubspotError('The service names the same page as the next one again');
      }

      buffer = buffer.concat(results.map((record) => ({ id: record.id, ...record.properties })));
      after = next;
      hasMore = !!after;
      if (after) {
        seen.add(after);
      }
    };

    // The caller takes a block with fewer records than it asked for as the last one, so pages are read until the block
    // is full or HubSpot has no more records
    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      // the caller has given up a block that is still being read, for example after its time limit: the records of
      // that block would be missing in the next ones
      isGivenUp ||= isReading;
      if (isGivenUp) {
        throw new HubspotError('A block of records was not read in time; start the search again');
      }
      isReading = true;
      try {
        const remaining = limit - recordsReturned;
        const wanted = Math.min(blockSize, remaining);

        while (hasMore && buffer.length < wanted) {
          await readPage(Math.min(blockSize, MAX_PAGE_SIZE, remaining - buffer.length));
        }

        const records = buffer.slice(0, wanted);

        if (records.length === 0) {
          return null;
        }

        buffer = buffer.slice(records.length);
        recordsReturned += records.length;

        return mapObjectToColumnFormat(records);
      } catch (error) {
        if (error instanceof HubspotError) {
          throw error;
        }
        throw new HubspotError(`Failed to search records: ${error.message || error}`);
      } finally {
        isReading = false;
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof HubspotError) {
      throw error;
    }
    throw new HubspotError(
      `Failed to initialize search for table ${tableName}: ${error.message || error}`
    );
  }
};
