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
import { AttioError } from '../../constants';
import { buildAttioFilter } from './apply-where-condition';
import { attioApiClient } from '../client';
import { formatAttioResponse, TAttioRecordAttributes } from '../format-response';
import { encodePathId } from '../../../../global/helpers/path-id';

export const searchAttioRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token'],
    ErrorClass: AttioError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new AttioError('Table name is required in opts.table');
  }

  const filter = where ? buildAttioFilter(where) : undefined;
  const orderBy = opts.orderBy as { column: string; ascending?: boolean } | undefined;
  const limit = (opts.limit as number | undefined) ?? Infinity;

  let offset = 0;
  const pageSize = 100;
  const checkPage = createPageCheck(AttioError);

  const readBlock = createBlockReader<TAttioRecordAttributes>(AttioError, limit, async (wanted) => {
    const size = Math.min(wanted, pageSize);
    const requestBody: Record<string, any> = { limit: size, offset };

    if (filter && Object.keys(filter).length > 0) {
      requestBody.filter = filter;
    }

    if (orderBy) {
      requestBody.sorts = [
        {
          attribute: orderBy.column,
          direction: orderBy.ascending !== false ? 'asc' : 'desc',
        },
      ];
    }

    const records =
      (await attioApiClient<TAttioRecordAttributes[]>({
        path: `/v2/objects/${encodePathId(tableName, 'table', AttioError)}/records/query`,
        method: 'POST',
        object: 'data',
        token,
        body: requestBody,
      })) || [];

    if (records.length > 0) {
      checkPage(getPageKey(records));
    }
    offset += records.length;

    // the service names no last page: it is the one with fewer records than asked for
    return { records, hasMore: records.length >= size };
  });

  const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    try {
      const records = await readBlock(blockSize);

      if (!records) {
        return null;
      }

      const formattedRecords = await formatAttioResponse(
        {
          data: records,
        },
        'objects',
        tableName,
        token
      );

      return mapObjectToColumnFormat(formattedRecords as Record<string, any>[]);
    } catch (error) {
      if (error instanceof AttioError) {
        throw error;
      }
      throw new AttioError(`Failed to search records: ${error?.message || error}`);
    }
  };

  return get_records;
};
