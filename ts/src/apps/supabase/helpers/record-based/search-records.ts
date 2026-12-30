import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader, IRecordPage } from '../../../../global/helpers/record-blocks';
import { SupabaseError } from '../../constants';
import { createSupabaseClient } from '../constants';
import { getSupabaseTablePath } from '../get-table-path';
import { applySupabaseWhereCondition } from './apply-where-condition';
import { getSupabasePageOrder } from './get-page-order';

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

  const limit = (opts.limit as number | undefined) ?? Infinity;
  let offset = 0;
  let isOrdered = false;

  /** Adds an order that decides between all rows, as each request is a query of its own */
  const addPageOrder = async (): Promise<void> => {
    const columns = await getSupabasePageOrder({
      token,
      projectId,
      tableName,
      asked: orderBy?.column,
      // the address is no public part of the client's query
      length: String((query as any).url ?? '').length,
    });
    columns.forEach((column) => {
      query = query.order(column);
    });
    isOrdered = true;
  };

  const readPage = async (): Promise<IRecordPage<Record<string, unknown>>> => {
    // the server gives as many rows as its own maximum allows, whatever the range is
    const { data, error, count } = await query.range(
      offset,
      offset + Math.min(limit - offset, PAGE_SIZE) - 1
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
  };

  const readBlock = createBlockReader<Record<string, unknown>>(SupabaseError, limit, async () => {
    if (!isOrdered && limit > PAGE_SIZE) {
      await addPageOrder();
    }
    const page = await readPage();
    if (isOrdered || !page.hasMore || offset >= limit) {
      return page;
    }
    // the maximum of the server is lower than the limit, so more pages follow: they need the order from the start
    offset = 0;
    await addPageOrder();
    return readPage();
  });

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
