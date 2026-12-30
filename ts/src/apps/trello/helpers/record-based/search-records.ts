/**
 * Trello Search Records
 *
 * Implements iterator-based search for Trello cards with filtering and pagination.
 * Cards are the "records" in the Trello record-based context.
 *
 * Since Trello API lacks server-side filtering, filtering is done client-side.
 *
 * One request gives at most 1000 cards of a list: a search that needs more of them ends with an error.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { trelloClient } from '../../client';
import { filterRecords, sortRecords } from './apply-where-condition';
import {
  getCustomFieldsForBoard,
  getIdsFromTablePath,
  MAX_PAGE_SIZE,
  transformCardToRecord,
  TrelloCard,
  TrelloRecordError,
} from './constants';

/**
 * Search for Trello cards (records) with filtering and pagination.
 * Returns an iterator function that yields batches of records in column format.
 */
export const searchTrelloRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, key } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'key'],
    ErrorClass: TrelloRecordError,
  });

  const tablePath = opts?.table;
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tablePath) {
    throw new TrelloRecordError('Table path is required in opts.table');
  }

  try {
    // Parse table path to get board and list IDs
    const { boardId, listId } = await getIdsFromTablePath(tablePath, token, key);

    // Get custom field definitions for the board
    const customFieldDefs = await getCustomFieldsForBoard({ token, key, boardId });

    // Fetch all cards from the list (Trello doesn't support pagination for cards)
    const cards = await trelloClient.get<TrelloCard[]>(`lists/${listId}/cards`, {
      token,
      key,
      params: {
        customFieldItems: 'true',
        fields: 'id,name,desc,closed,due,dueComplete,start,pos,idList,idBoard,idMembers,idLabels,shortUrl,url,dateLastActivity',
      },
    });

    const isComplete = cards.length < MAX_PAGE_SIZE;
    const orderBy = opts?.orderBy as { field: string; direction?: string } | undefined;
    const checkComplete = () => {
      if (!isComplete) {
        throw new TrelloRecordError(
          `The list has ${MAX_PAGE_SIZE} cards or more; Trello returns no more than that for one request, so the ` +
            'result of the search can be incomplete'
        );
      }
    };
    // the first records of an order can be among the cards that are missing
    if (orderBy?.field && limit > 0) {
      checkComplete();
    }

    // Transform cards to flat records
    let records = cards.map((card) => transformCardToRecord(card, customFieldDefs));

    // Apply client-side WHERE filtering
    records = filterRecords(records, where);

    // Apply sorting
    records = sortRecords(records, orderBy);

    let isRead = false;
    const readBlock = createBlockReader(TrelloRecordError, limit, async () => {
      if (isRead) {
        checkComplete();
      }
      isRead = true;
      return { records, hasMore: !isComplete };
    });

    /**
     * Iterator function that returns batches of records
     */
    const getRecords: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      const block = await readBlock(blockSize);

      // Return records in column format
      return block && mapObjectToColumnFormat(block);
    };

    return getRecords;
  } catch (error) {
    if (error instanceof TrelloRecordError) {
      throw error;
    }

    throw new TrelloRecordError(`Failed to search records: ${error}`);
  }
};
