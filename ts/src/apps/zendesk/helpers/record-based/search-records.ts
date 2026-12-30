import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { nextListPosition } from '../../../../global/helpers/list-position';
import { createBlockReader, createPageCheck } from '../../../../global/helpers/record-blocks';
import { ZendeskError } from '../../constants';
import { zendeskApiClient } from '../constants';
import {
  applyZendeskWhereCondition,
  applyZendeskCustomObjectWhereCondition,
  TZendeskCustomObjectFilter,
} from './apply-where-condition';
import { TZendeskTable } from './get-table-list';
import { formatZendeskRecordsResponse, isCustomZendeskObject } from './constants';
import { getTypeFilter, getRecordsFromResponse } from './shared-utils';
import {
  TZendeskSearchResponse,
  TZendeskListResponse,
  TZendeskCustomObjectSearchResponse,
  ZENDESK_PAGE_SIZE,
} from './types';

/** The service gives no records after these: of a query with a condition, and of a table as a whole */
const MAX_FOUND_RECORDS = 1000;
const MAX_LISTED_RECORDS = 10_000;

export const searchZendeskRecords: TQoreSearchRecordsFunction = async (
  context,
  whereConditions,
  searchOptions
) => {
  const { token, url } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token', 'url'],
    ErrorClass: ZendeskError,
  });

  const tableName = searchOptions?.table as TZendeskTable;
  if (!tableName) {
    throw new ZendeskError('Table name is required for search');
  }

  const isCustomObject = isCustomZendeskObject(tableName);
  const orderBy = searchOptions?.orderBy as { column: string; ascending?: boolean } | undefined;
  const limit = (searchOptions?.limit as number | undefined) ?? Infinity;

  let currentPage = 1;
  // the same for all pages: the service counts them from it
  const pageSize = Math.min(limit, ZENDESK_PAGE_SIZE);
  let afterCursor: string | undefined = undefined;

  const whereClause = isCustomObject ? '' : applyZendeskWhereCondition(whereConditions, tableName);
  const customObjectFilter = isCustomObject
    ? applyZendeskCustomObjectWhereCondition(whereConditions, tableName)
    : undefined;

  const positions = new Set<string>();
  const checkPage = createPageCheck(ZendeskError);
  const maxRecords = whereClause ? MAX_FOUND_RECORDS : MAX_LISTED_RECORDS;

  const readBlock = createBlockReader<Record<string, any>>(ZendeskError, limit, async () => {
    if (isCustomObject) {
      const result = await searchCustomObjectRecords({
        token,
        url,
        tableName,
        filter: customObjectFilter,
        pageSize,
        afterCursor,
        orderBy,
      });

      if (result.hasMore) {
        afterCursor = nextListPosition(result.afterCursor, positions);
      }
      return { records: result.records, hasMore: result.hasMore };
    }

    if ((currentPage - 1) * pageSize >= maxRecords) {
      throw new ZendeskError(
        `Zendesk gives no more than ${maxRecords} records for one search${whereClause ? ' with a condition' : ''}, ` +
          'and more match; the result of the search is incomplete'
      );
    }

    let records: Array<Record<string, any>>;
    let nextPage: string | null | undefined;
    if (whereClause) {
      const response = await zendeskApiClient<TZendeskSearchResponse>({
        path: 'search.json',
        method: 'GET',
        token,
        url,
        params: {
          query: buildSearchQuery(tableName, whereClause),
          per_page: String(pageSize),
          page: String(currentPage),
          ...(orderBy?.column && { sort_by: mapSortField(orderBy.column) }),
          ...(orderBy && { sort_order: orderBy.ascending === false ? 'desc' : 'asc' }),
        },
      });

      if (!Array.isArray(response?.results)) {
        throw new ZendeskError('The answer has no list of records');
      }
      records = response.results;
      nextPage = response?.next_page;
    } else {
      const response = await zendeskApiClient<TZendeskListResponse>({
        path: `${tableName}.json`,
        method: 'GET',
        token,
        url,
        params: {
          per_page: String(pageSize),
          page: String(currentPage),
          ...(orderBy?.column && { sort_by: orderBy.column }),
          ...(orderBy && { sort_order: orderBy.ascending === false ? 'desc' : 'asc' }),
        },
      });

      records = getRecordsFromResponse(response, tableName);
      nextPage = response?.next_page;
    }

    if (records.length > 0) {
      checkPage([records[0].id, records[records.length - 1].id]);
    }
    currentPage++;

    return { records, hasMore: !!nextPage };
  });

  const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    try {
      const records = await readBlock(blockSize);
      if (!records) {
        return {};
      }

      const formattedResults = await formatZendeskRecordsResponse({
        records,
        tableName,
        token,
        url,
      });

      return mapObjectToColumnFormat(formattedResults);
    } catch (error) {
      if (error instanceof ZendeskError) {
        throw error;
      }
      throw new ZendeskError(`Failed to search records in table ${tableName}: ${error}`);
    }
  };

  return get_records;
};

const buildSearchQuery = (
  tableName: TZendeskTable,
  whereClause: string
): string => {
  const typeFilter = getTypeFilter(tableName);

  if (whereClause) {
    return `${typeFilter} ${whereClause}`;
  }

  return typeFilter;
};

const mapSortField = (field: string): string => {
  const sortFieldMap: Record<string, string> = {
    created_at: 'created_at',
    updated_at: 'updated_at',
    status: 'status',
    priority: 'priority',
    type: 'ticket_type',
  };

  return sortFieldMap[field] || field;
};

const searchCustomObjectRecords = async (options: {
  token: string;
  url: string;
  tableName: TZendeskTable;
  filter?: TZendeskCustomObjectFilter;
  pageSize: number;
  afterCursor?: string;
  orderBy?: { column: string; ascending?: boolean };
}): Promise<{
  records: Array<Record<string, any>>;
  hasMore: boolean;
  afterCursor?: string;
}> => {
  const { token, url, tableName, filter, pageSize, afterCursor, orderBy } = options;

  const sort = orderBy?.column
    ? orderBy.ascending === false
      ? `-${orderBy.column}`
      : orderBy.column
    : undefined;

  const params: Record<string, string> = {
    'page[size]': String(pageSize),
  };

  if (afterCursor) {
    params['page[after]'] = afterCursor;
  }

  if (sort) {
    params['sort'] = sort;
  }

  const response = await zendeskApiClient<TZendeskCustomObjectSearchResponse>({
    path: `custom_objects/${tableName}/records/search`,
    method: 'POST',
    token,
    url,
    params,
    body: filter ? { filter } : {},
  });

  return {
    records: response?.custom_object_records || [],
    hasMore: response?.meta?.has_more || false,
    afterCursor: response?.meta?.after_cursor,
  };
};
