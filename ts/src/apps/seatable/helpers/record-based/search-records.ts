import { TQoreSearchRecordsFunction, TQoreSearchRecordsIterator } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader, createPageCheck, getPageKey } from '../../../../global/helpers/record-blocks';
import { seatableClient, SeaTableSqlResponse } from '../../client';
import { SeaTableError } from '../../constants';
import { buildSeaTableFilter, escapeIdentifier } from './apply-where-condition';

export const searchSeaTableRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'url'],
    ErrorClass: SeaTableError,
  });

  const MAX_PAGE_SIZE = 1000;
  const tableName = opts?.table;
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tableName) {
    throw new SeaTableError('Table name is required in opts.table');
  }

  try {
    let offset = 0;
    const checkPage = createPageCheck(SeaTableError);

    const readBlock = createBlockReader(SeaTableError, limit, async (wanted) => {
      const pageSize = Math.min(wanted, MAX_PAGE_SIZE);

      // Build SQL query
      let sql = `SELECT * FROM \`${escapeIdentifier(tableName)}\``;

      // Add WHERE clause if conditions provided
      if (where) {
        const filterString = buildSeaTableFilter(where);
        if (filterString) {
          sql += ` WHERE ${filterString}`;
        }
      }

      // Handle ordering
      const orderBy = opts.orderBy as { field: string; direction?: string } | undefined;
      if (orderBy) {
        const direction = orderBy.direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
        sql += ` ORDER BY \`${escapeIdentifier(orderBy.field)}\` ${direction}`;
      }

      // Add pagination
      sql += ` LIMIT ${pageSize} OFFSET ${offset}`;

      // Execute SQL query
      const response = await seatableClient.basePost<SeaTableSqlResponse>(
        'sql/',
        { sql, convert_keys: true },
        { connectionOptions: { url, token } }
      );

      const records = response?.results || [];

      if (records.length > 0) {
        checkPage(getPageKey(records));
      }
      offset += records.length;

      // the service names no last page: it is the one with fewer records than asked for
      return { records, hasMore: records.length >= pageSize };
    });

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const records = await readBlock(blockSize);

        return records && mapObjectToColumnFormat(records);
      } catch (error) {
        if (error instanceof SeaTableError) {
          throw error;
        }
        throw new SeaTableError(`Failed to search records: ${error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof SeaTableError) {
      throw error;
    }
    throw new SeaTableError(`Failed to initialize search for table ${tableName}: ${error}`);
  }
};
