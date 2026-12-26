import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import {
  createBlockReader,
  createPageCheck,
  getPageKey,
} from '../../../../global/helpers/record-blocks';
import { fromV3Response, nocodbClient, NocoDBV3Response } from '../../client';
import { NocoDBError } from '../../constants';
import { buildNocoDBFilter } from './apply-where-condition';
import { getNocoDBTableIdByPath } from './get-table-list';

export const searchNocoDBRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, url } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'url'],
    ErrorClass: NocoDBError,
  });

  const MAX_PAGE_SIZE = 100;
  const tablePath = opts?.table;
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tablePath) {
    throw new NocoDBError('Table path is required in opts.table');
  }

  try {
    // Parse hierarchical table path (workspace/base/table) to get baseId and tableId
    const { baseId, tableId } = await getNocoDBTableIdByPath({ token, url, tablePath });

    const queryParams: Record<string, string> = {};

    // Build filter if where condition is provided
    if (where) {
      const filterString = buildNocoDBFilter(where);
      if (filterString) {
        queryParams.where = filterString;
      }
    }

    // Handle ordering - v3 API requires JSON format: [{"direction":"asc|desc","field":"FieldName"}]
    const orderBy = opts.orderBy as { field: string; direction?: string } | undefined;
    if (orderBy) {
      const direction = orderBy.direction || 'asc';
      queryParams.sort = JSON.stringify([{ field: orderBy.field, direction }]);
    }

    // the same for all pages: the service counts them from it
    const pageSize = Math.min(limit, MAX_PAGE_SIZE);
    let offset = 0;
    // the parameters of the next page, as the service gives them
    let nextParams: Record<string, string> | undefined;
    const checkPage = createPageCheck(NocoDBError);

    const readBlock = createBlockReader<Record<string, unknown>>(NocoDBError, limit, async () => {
      // v3 API endpoint: /api/v3/data/{baseId}/{tableId}/records
      const response = await nocodbClient.get<NocoDBV3Response>(
        `data/${baseId}/${tableId}/records`,
        {
          token,
          connectionOptions: { url },
          params: {
            ...queryParams,
            limit: String(pageSize),
            pageSize: String(pageSize),
            ...(nextParams ?? { offset: String(offset) }),
          },
        }
      );

      // v3 response format: { records: [{ id, fields }] }
      const records = fromV3Response(response?.records || []);

      if (records.length > 0) {
        checkPage(getPageKey(records));
      }
      offset += records.length;

      // only the parameters: the request goes to the server of the connection in any case
      nextParams = response?.next
        ? Object.fromEntries(new URL(response.next, 'http://localhost').searchParams)
        : undefined;
      const hasMore =
        response?.next !== undefined
          ? !!nextParams
          : typeof response?.pageInfo?.isLastPage === 'boolean'
            ? !response.pageInfo.isLastPage
            : records.length >= pageSize;
      if (hasMore && records.length === 0) {
        throw new NocoDBError(
          'The answer has no records, but says that more follow; the result of the search is incomplete'
        );
      }

      return { records, hasMore };
    });

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const records = await readBlock(blockSize);

        return records && mapObjectToColumnFormat(records);
      } catch (error) {
        if (error instanceof NocoDBError) {
          throw error;
        }
        throw new NocoDBError(`Failed to search records: ${error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof NocoDBError) {
      throw error;
    }
    throw new NocoDBError(`Failed to initialize search for table ${tablePath}: ${error}`);
  }
};
