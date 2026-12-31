import { PageObjectResponse } from '@notionhq/client';
import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { NotionError } from '../../constants';
import {
  createNotionClient,
  getNotionDataSourceByTitle,
  mapNotionPropertiesToSimpleObject,
} from '../constants';
import { buildNotionFilter } from './apply-where-condition';

/** The number of records that a page has at most */
const MAX_PAGE_SIZE = 100;

export const searchNotionRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token'],
    ErrorClass: NotionError,
  });

  const tableName = opts?.table;

  if (!tableName) {
    throw new NotionError('Table name is required in opts.table');
  }

  try {
    const dataSource = await getNotionDataSourceByTitle({ token, titleQuery: tableName });
    const notion = createNotionClient(token);

    const filter = where ? buildNotionFilter(where, dataSource.properties) : undefined;

    const queryParams: any = {
      data_source_id: dataSource.id,
    };

    if (filter) {
      queryParams.filter = filter;
    }

    const orderBy = opts.orderBy as { column: string; ascending?: boolean };

    if (orderBy) {
      const direction = orderBy.ascending ? 'ascending' : 'descending';

      queryParams.sorts = [
        {
          ...(['created_time', 'last_edited_time'].includes(orderBy.column)
            ? {
                timestamp: orderBy.column,
              }
            : {
                property: orderBy.column,
              }),
          direction,
        },
      ];
    }

    const limit = (opts.limit as number | undefined) ?? Infinity;
    let cursor: string | undefined;
    // the positions that the pages have given
    const seen = new Set<string>();
    let hasMore = true;
    // records that are read but not asked for yet
    let buffer: Record<string, any>[] = [];
    let recordsReturned = 0;
    let isReading = false;
    let isGivenUp = false;
    // Notion gives a limited number of records for one query; after them it names no further page, but says so
    let incomplete = false;

    const readPage = async (size: number) => {
      const response = await notion.dataSources.query({
        ...queryParams,
        page_size: size,
        ...(cursor && { start_cursor: cursor }),
      });
      const next = response.has_more ? response.next_cursor || undefined : undefined;

      if (!Array.isArray(response.results)) {
        throw new NotionError('The answer has no list of records');
      }

      if (next && seen.has(next)) {
        throw new NotionError('The service names the same page as the next one again');
      }

      buffer = buffer.concat(
        response.results.map((page) => {
          const pageObj = page as PageObjectResponse;
          return mapNotionPropertiesToSimpleObject(
            {
              ...pageObj.properties,
              id: { type: 'id', id: pageObj.id },
              created_time: { type: 'date', date: { start: pageObj.created_time } },
              last_edited_time: { type: 'date', date: { start: pageObj.last_edited_time } },
            },
            'id'
          );
        })
      );
      incomplete = response.request_status?.type === 'incomplete';
      cursor = next;
      hasMore = !!cursor;
      if (cursor) {
        seen.add(cursor);
      }
    };

    // The caller takes a block with fewer records than it asked for as the last one, so pages are read until the block
    // is full or Notion has no more records
    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      // the caller has given up a block that is still being read, for example after its time limit: the records of
      // that block would be missing in the next ones
      isGivenUp ||= isReading;
      if (isGivenUp) {
        throw new NotionError('A block of records was not read in time; start the search again');
      }
      isReading = true;
      try {
        const remaining = limit - recordsReturned;
        const wanted = Math.min(blockSize, remaining);

        while (hasMore && buffer.length < wanted) {
          await readPage(Math.min(blockSize, MAX_PAGE_SIZE, remaining - buffer.length));
        }

        if (incomplete && buffer.length < wanted) {
          throw new NotionError(
            'The search matches more records than Notion gives for one query (10,000 by default); ' +
              'narrow the search with a condition, or set a limit'
          );
        }

        const records = buffer.slice(0, wanted);

        if (records.length === 0) {
          return null;
        }

        buffer = buffer.slice(records.length);
        recordsReturned += records.length;

        return mapObjectToColumnFormat(records);
      } catch (error) {
        if (error instanceof NotionError) {
          throw error;
        }
        throw new NotionError(`Failed to search records: ${error.message || error}`);
      } finally {
        isReading = false;
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof NotionError) {
      throw error;
    }
    throw new NotionError(
      `Failed to initialize search for table ${tableName}: ${error.message || error}`
    );
  }
};
