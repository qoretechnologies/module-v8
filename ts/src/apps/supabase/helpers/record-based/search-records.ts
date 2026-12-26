import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { SupabaseError } from '../../constants';
import { createSupabaseClient } from '../constants';
import { getSupabaseTablePath } from '../get-table-path';
import { applySupabaseWhereCondition } from './apply-where-condition';

/** The greatest number of rows of a page: the default of the service, which a project can change */
const PAGE_SIZE = 1000;

export const searchSupabaseRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, projectId } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'projectId'],
    ErrorClass: SupabaseError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new SupabaseError('Table name is required in opts.table');
  }

  const client = createSupabaseClient({ token, projectId });
  let query = client.from(getSupabaseTablePath(tableName)).select('*', { count: 'exact' });

  if (where) {
    query = applySupabaseWhereCondition(query, where);
  }

  const orderBy = opts.orderBy as { column: string; ascending?: boolean };

  if (orderBy) {
    query = query.order(orderBy.column, {
      ascending: orderBy.ascending ?? true,
    });
  }

  let offset = 0;
  const readBlock = createBlockReader<Record<string, unknown>>(
    SupabaseError,
    (opts.limit as number | undefined) ?? Infinity,
    async (wanted) => {
      // the server gives as many rows as its own maximum allows, whatever the range is
      const { data, error, count } = await query.range(
        offset,
        offset + Math.min(wanted, PAGE_SIZE) - 1
      );

      if (error) {
        throw new SupabaseError(`Supabase error: ${error.message}`);
      }

      const records = data ?? [];
      const isCounted = typeof count === 'number';
      if (isCounted && offset < count && !records.length) {
        throw new SupabaseError(
          `The list is incomplete: the server counts ${count} rows, but gives only ${offset}`
        );
      }
      offset += records.length;
      return { records, hasMore: isCounted ? offset < count : records.length > 0 };
    }
  );

  const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    try {
      const block = await readBlock(blockSize);
      return block && mapObjectToColumnFormat(block);
    } catch (error) {
      if (error instanceof SupabaseError) {
        throw error;
      }
      throw new SupabaseError(`Failed to search records: ${error.message || error}`);
    }
  };

  return get_records;
};
