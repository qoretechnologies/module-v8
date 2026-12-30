import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { nextListPosition } from '../../../../global/helpers/list-position';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { MONDAY_ITEMS_PAGE_SIZE, MondayError } from '../../constants';
import {
  buildMondayFilter,
  formatMondayQueryFieldValues,
  serializeMondayQueryParams,
  TMondayItemsQuery,
} from './apply-where-condition';
import { getMondayBoardIdByName, TMondayItemsPageResponse } from './constants';
import { callMondayAPI, formatMondayRecordResponse } from '../constants';
import { MondaySearchOptions } from './options';

export const searchMondayRecords: TQoreSearchRecordsFunction<typeof MondaySearchOptions> = async (
  ctx,
  where,
  opts
) => {
  const { token } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token'],
    ErrorClass: MondayError,
  });

  const tableName = opts?.table;
  const limit = (opts?.limit as number | undefined) ?? Infinity;
  const groupId = opts?.group_id as string | undefined;

  if (!tableName) {
    throw new MondayError('Table name is required in opts.table');
  }

  try {
    const boardId = await getMondayBoardIdByName(token, tableName);

    if (!boardId) {
      throw new MondayError(`Board with name "${tableName}" not found`);
    }

    const formattedWhere = where ? await formatMondayQueryFieldValues(token, boardId, where) : null;
    let queryParams = formattedWhere ? buildMondayFilter(formattedWhere) : undefined;

    const orderBy = opts.orderBy as { column: string; ascending?: boolean } | undefined;

    if (orderBy) {
      const direction = orderBy.ascending !== false ? 'asc' : 'desc';
      let column_id = orderBy.column;

      if (column_id === 'created_at') {
        column_id = '__creation_log__';
      } else if (column_id === 'updated_at') {
        column_id = '__last_updated__';
      }

      queryParams = {
        ...queryParams,
        order_by: {
          column_id,
          direction,
        },
      } as TMondayItemsQuery;
    }

    let cursor: string | null = null;
    const positions = new Set<string>();

    const buildItemsPageQuery = (pageSize: number, cursorValue: string | null): string => {
      const itemsPageParams = [
        `limit: ${pageSize}`,
        cursorValue ? `cursor: "${cursorValue}"` : null,
        !cursorValue && queryParams
          ? `query_params: ${serializeMondayQueryParams(queryParams)}`
          : null,
      ]
        .filter(Boolean)
        .join('\n                    ');

      const itemsPageFragment = `
                  items_page(
                    ${itemsPageParams}
                  ) {
                    cursor
                    items {
                      id
                      name
                      created_at
                      updated_at
                      column_values {
                        id
                        text
                        value
                        type
                        column {
                          title
                          settings
                        }
                      }
                    }
                  }`;

      if (groupId) {
        return `
            query {
              boards(ids: ${boardId}) {
                groups(ids: "${groupId}") {${itemsPageFragment}
                }
              }
            }
          `;
      }

      return `
            query {
              boards(ids: ${boardId}) {${itemsPageFragment}
              }
            }
          `;
    };

    const readBlock = createBlockReader(MondayError, limit, async () => {
      const response = await callMondayAPI<TMondayItemsPageResponse>({
        query: buildItemsPageQuery(Math.min(limit, MONDAY_ITEMS_PAGE_SIZE), cursor),
        token,
      });

      const itemsPage = groupId
        ? response.data?.boards?.[0]?.groups?.[0]?.items_page
        : response.data?.boards?.[0]?.items_page;

      if (!Array.isArray(itemsPage?.items)) {
        throw new MondayError('The answer has no list of items');
      }

      // the service names the next page, also after one with fewer items than asked for
      cursor = itemsPage.cursor ? nextListPosition(itemsPage.cursor, positions) : null;

      return { records: itemsPage.items, hasMore: !!cursor };
    });

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const items = await readBlock(blockSize);

        return items && mapObjectToColumnFormat(formatMondayRecordResponse(items));
      } catch (error) {
        if (error instanceof MondayError) {
          throw error;
        }
        throw new MondayError(`Failed to search records: ${error.message || error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof MondayError) {
      throw error;
    }
    throw new MondayError(
      `Failed to initialize search for table ${tableName}: ${error.message || error}`
    );
  }
};
