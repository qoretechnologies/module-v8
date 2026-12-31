import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { apiPath } from '../../../../global/helpers/path-id';
import { baserowClient } from '../../client';
import { BaserowError } from '../../constants';
import { buildBaserowFilter } from './apply-where-condition';
import { getBaserowTableIdByName } from './constants';

/** The number of records that Baserow gives in a page at most */
const MAX_PAGE_SIZE = 200;

/** A page of a table: "count" is the number of all records that match */
type TBaserowPage = { count?: unknown; results?: unknown };

export const searchBaserowRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'url'],
    ErrorClass: BaserowError,
  });

  const tableName = opts?.table;
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tableName) {
    throw new BaserowError('Table name is required in opts.table');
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

    const orderBy = opts.orderBy as { column: string; ascending?: boolean } | undefined;

    if (orderBy) {
      const direction = orderBy.ascending !== false ? '' : '-';
      filterParams.order_by = `${direction}${orderBy.column}`;
    }

    // The place of a page is its number times its size, so the size is the same for the whole search.  Records that are
    // read but not asked for yet wait in the buffer.
    const pageSize = Math.min(MAX_PAGE_SIZE, limit);
    let page = 1;
    let hasMore = limit > 0;
    let buffer: Record<string, any>[] = [];
    let returned = 0;

    const readPage = async () => {
      const response = await baserowClient.get<TBaserowPage>(
        apiPath`database/rows/table/${tableId}`,
        {
          token,
          connectionOptions: { url },
          params: { ...filterParams, page: String(page), size: String(pageSize) },
        }
      );
      const { count, results } = response || {};

      if (!Number.isSafeInteger(count) || (count as number) < 0 || !Array.isArray(results)) {
        throw new BaserowError(
          `The answer for page ${page} has no valid record count or no records`
        );
      }

      const more = page * pageSize < (count as number);
      if (more && results.length < pageSize) {
        throw new BaserowError(
          `Page ${page} has ${results.length} records instead of ${pageSize}, but it is not the last one`
        );
      }

      buffer = buffer.concat(results);
      hasMore = more;
      page += 1;
    };

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const wanted = Math.min(blockSize, limit - returned);

        while (hasMore && buffer.length < wanted) {
          await readPage();
        }

        const records = buffer.slice(0, wanted);
        if (records.length === 0) {
          return null;
        }

        buffer = buffer.slice(records.length);
        returned += records.length;

        return mapObjectToColumnFormat(records);
      } catch (error) {
        if (error instanceof BaserowError) {
          throw error;
        }
        throw new BaserowError(`Failed to search records: ${error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof BaserowError) {
      throw error;
    }
    throw new BaserowError(`Failed to initialize search for table ${tableName}: ${error}`);
  }
};
