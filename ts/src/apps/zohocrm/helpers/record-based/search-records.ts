import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader, createPageCheck, getPageKey } from '../../../../global/helpers/record-blocks';
import { ZohoCrmError } from '../../constants';
import { zohoCrmApiClient } from '../constants';
import { extractZohoCrmErrorMessage } from '../extract-error';
import { applyZohoCrmWhereCondition } from './apply-where-condition';
import { getZohoCrmModuleFieldApiNames } from '../get-module-fields';

/** The records of one request */
const PAGE_SIZE = 200;

/** The service gives no records of a query after these */
const MAX_RECORDS = 100_000;

type TZohoCrmSearchResponse = {
  data: Array<Record<string, any>>;
  info: {
    count: number;
    more_records: boolean;
  };
};

export const searchZohoCrmRecords: TQoreSearchRecordsFunction = async (
  context,
  whereConditions,
  searchOptions
) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: ZohoCrmError,
  });

  const tableName = searchOptions?.table;
  if (!tableName) {
    throw new ZohoCrmError('Table name is required for search');
  }

  const orderBy = searchOptions?.orderBy as { column: string; ascending?: boolean };

  let currentOffset = 0;
  const limit = (searchOptions?.limit as number | undefined) ?? Infinity;

  const tableFields = await getZohoCrmModuleFieldApiNames({
    token,
    url,
    moduleApiName: tableName,
  });

  const checkPage = createPageCheck(ZohoCrmError);

  const readBlock = createBlockReader<Record<string, any>>(ZohoCrmError, limit, async (wanted) => {
    if (currentOffset >= MAX_RECORDS) {
      throw new ZohoCrmError(
        `Zoho CRM gives no more than ${MAX_RECORDS} records for one search, and more match; the result of the search ` +
          'is incomplete'
      );
    }

    let coqlQuery = `select ${tableFields.join(', ')} from ${tableName}`;

    const whereClause = applyZohoCrmWhereCondition(whereConditions);
    if (whereClause) {
      coqlQuery += ` where ${whereClause}`;
    }

    if (orderBy?.column) {
      const orderDirection = orderBy.ascending === false ? 'desc' : 'asc';
      coqlQuery += ` order by ${orderBy.column} ${orderDirection}`;
    }

    coqlQuery += ` limit ${Math.min(wanted, PAGE_SIZE)}`;
    if (currentOffset > 0) {
      coqlQuery += ` offset ${currentOffset}`;
    }

    const response = await zohoCrmApiClient<TZohoCrmSearchResponse>({
      path: 'coql',
      method: 'POST',
      token,
      url,
      body: {
        select_query: coqlQuery,
      },
    });

    const records = response?.data || [];
    const hasMore = response?.info?.more_records || false;

    if (records.length > 0) {
      checkPage(getPageKey(records));
    } else if (hasMore) {
      throw new ZohoCrmError(
        'The answer has no records, but says that more follow; the result of the search is incomplete'
      );
    }
    currentOffset += records.length;

    return { records, hasMore };
  });

  const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    try {
      const records = await readBlock(blockSize);

      return records ? mapObjectToColumnFormat(records) : {};
    } catch (error) {
      if (error instanceof ZohoCrmError) {
        throw error;
      }
      throw new ZohoCrmError(
        `Failed to search records in table ${tableName}: ${extractZohoCrmErrorMessage(error)}`
      );
    }
  };

  return get_records;
};
