import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { AirtableError } from '../../constants';
import { buildAirtableFilterFormula } from './apply-where-condition';
import { AIRTABLE_MAX_PAGE_SIZE, createAirtablePageReader, parseTableIdentifier } from './constants';

export const searchAirtableRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token'],
    ErrorClass: AirtableError,
  });

  const tableName = opts?.table;
  // without a limit, all matching records are returned
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tableName) {
    throw new AirtableError('Table name is required in opts.table');
  }

  try {
    const { baseId: resolvedBaseId, tableId } = await parseTableIdentifier({
      token,
      tableName,
    });

    const params: Record<string, string> = {
      pageSize: String(Math.min(AIRTABLE_MAX_PAGE_SIZE, limit)),
    };

    if (where) {
      const filterByFormula = buildAirtableFilterFormula(where);
      if (filterByFormula) {
        params.filterByFormula = filterByFormula;
      }
    }

    const orderBy = opts.orderBy as { column: string; ascending?: boolean } | undefined;
    if (orderBy) {
      params['sort[0][field]'] = orderBy.column;
      params['sort[0][direction]'] = orderBy.ascending !== false ? 'asc' : 'desc';
    }

    const readBlock = createBlockReader(
      AirtableError,
      limit,
      createAirtablePageReader(token, `/v0/${resolvedBaseId}/${tableId}`, params)
    );

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const records = await readBlock(blockSize);
        return (
          records &&
          mapObjectToColumnFormat(
            records.map((record) => ({
              id: record.id,
              createdTime: record.createdTime,
              ...record.fields,
            }))
          )
        );
      } catch (error) {
        if (error instanceof AirtableError) {
          throw error;
        }
        throw new AirtableError(`Failed to search records: ${error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof AirtableError) {
      throw error;
    }
    throw new AirtableError(`Failed to initialize search for table ${tableName}: ${error}`);
  }
};
