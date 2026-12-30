/**
 * NetSuite Search Records
 *
 * Implements paginated search using SuiteQL. Returns an iterator function
 * that yields record batches in column format.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { fetchSuiteQlData } from '../constants';
import { buildSuiteQlWhereClause } from './apply-where-condition';
import {
  escapeSqlIdentifier,
  hasRecordId,
  MAX_PAGE_SIZE,
  MAX_QUERY_RECORDS,
  NetsuiteRecordError,
} from './constants';

/**
 * Search NetSuite records using SuiteQL with pagination.
 * Returns an iterator that yields batches of records in column format.
 */
export const searchNetsuiteRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, account_id } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'account_id'],
    ErrorClass: NetsuiteRecordError,
  });

  const recordType = opts?.table;

  if (!recordType) {
    throw new NetsuiteRecordError('Table name is required in opts.table');
  }

  const safeRecordType = escapeSqlIdentifier(recordType);
  const whereClause = buildSuiteQlWhereClause(where);

  // Build ORDER BY clause
  let orderByClause = '';
  const orderBy = opts?.orderBy as { field: string; direction?: string } | undefined;
  if (orderBy?.field) {
    const safeField = escapeSqlIdentifier(orderBy.field);
    const direction = orderBy.direction === 'desc' ? 'DESC' : 'ASC';
    orderByClause = ` ORDER BY ${safeField} ${direction}`;
  }

  const baseQuery = `SELECT * FROM ${safeRecordType}${
    whereClause ? ` WHERE ${whereClause}` : ''
  }${orderByClause}`;

  const limit = (opts?.limit as number | undefined) ?? Infinity;
  // the query of all pages, once it is known
  let query = limit <= MAX_PAGE_SIZE ? baseQuery : undefined;

  /** Returns the query with an order that decides between all records, as each page is a query of its own */
  const getPagedQuery = async (): Promise<string> =>
    orderBy?.field?.toLowerCase() !== 'id' &&
    (await hasRecordId({ token, accountId: account_id, recordType }))
      ? `${baseQuery}${orderByClause ? ',' : ' ORDER BY'} id ASC`
      : baseQuery;
  // the same for all pages: the service takes only an offset that is a multiple of it
  const pageSize = Math.min(limit, MAX_PAGE_SIZE);
  let offset = 0;

  const readBlock = createBlockReader<Record<string, unknown>>(
    NetsuiteRecordError,
    limit,
    async () => {
      if (offset >= MAX_QUERY_RECORDS) {
        throw new NetsuiteRecordError(
          `The list is incomplete: NetSuite gives only ${MAX_QUERY_RECORDS} records of a query, and more can follow; use a condition or a limit`
        );
      }
      query ??= await getPagedQuery();
      const { items, hasMore } = await fetchSuiteQlData({
        accountId: account_id,
        token,
        q: query,
        limit: pageSize,
        offset,
      });
      const records = (items ?? []) as Record<string, unknown>[];
      if (hasMore && !records.length) {
        throw new NetsuiteRecordError(
          'The list is incomplete: NetSuite says that more records follow, but gives none'
        );
      }
      offset += records.length;
      // the service does not say that it leaves out the records after its greatest number
      return { records, hasMore: !!hasMore || offset >= MAX_QUERY_RECORDS };
    }
  );

  const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    try {
      const block = await readBlock(blockSize);
      return block && mapObjectToColumnFormat(block);
    } catch (error) {
      if (error instanceof NetsuiteRecordError) {
        throw error;
      }
      throw new NetsuiteRecordError(`Failed to search records: ${error}`);
    }
  };

  return get_records;
};
