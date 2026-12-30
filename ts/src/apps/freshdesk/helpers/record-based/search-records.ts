/**
 * Freshdesk Search Records
 *
 * Implements iterator-based search for Freshdesk entities with filtering and pagination.
 * Uses search endpoint when WHERE conditions are provided, list endpoint otherwise.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader, IRecordPage } from '../../../../global/helpers/record-blocks';
import { freshdeskClient } from '../../client';
import { buildFreshdeskWhere } from './apply-where-condition';
import {
  ENTITY_CONFIG,
  FreshdeskRecordError,
  MAX_PAGE_SIZE,
  MAX_SEARCH_PAGES,
  MAX_TICKET_PAGES,
  SEARCH_PAGE_SIZE,
  resolveEntity,
  transformEntityToRecord,
} from './constants';
import { createTicketReader } from './ticket-lists';

/** Refuses an answer without a list of records */
const checkItems = (items: unknown) => {
  if (!Array.isArray(items)) {
    throw new FreshdeskRecordError('The answer has no list of records');
  }
};

/**
 * Search for Freshdesk records with filtering and pagination.
 * Returns an iterator function that yields batches of records in column format.
 */
export const searchFreshdeskRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, subdomain } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'subdomain'],
    ErrorClass: FreshdeskRecordError,
  });

  const tablePath = opts?.table;
  const entity = resolveEntity(tablePath);
  // without a limit, all matching records are returned
  const limit = (opts?.limit as number | undefined) ?? Infinity;
  const config = ENTITY_CONFIG[entity];
  const connOpts = { connectionOptions: { subdomain } };

  try {
    // Build WHERE condition if provided
    const whereResult = where ? buildFreshdeskWhere(where) : null;
    const serverQuery = whereResult?.query || null;
    const clientFilter = whereResult?.clientFilter || null;

    // Handle ordering
    const orderBy = opts?.orderBy as { field: string; direction?: string } | undefined;

    let currentPage = 1;

    const readListPage = async (
      listParams: Record<string, string>,
      page: number
    ): Promise<IRecordPage<Record<string, unknown>>> => {
      if (entity === 'Tickets' && page > MAX_TICKET_PAGES) {
        throw new FreshdeskRecordError(
          `Freshdesk gives at most ${MAX_TICKET_PAGES * MAX_PAGE_SIZE} tickets of a list, and more can follow: ` +
            'add a condition that Freshdesk checks itself (==, <, <=, > or >=), or use a limit'
        );
      }

      // every page has the same size, as the service finds the place of a page with it
      const params: Record<string, string> = {
        per_page: String(MAX_PAGE_SIZE),
        page: String(page),
        ...listParams,
      };

      // Apply ordering on list endpoints
      if (orderBy?.field) {
        params.order_by = orderBy.field;
        params.order_type = orderBy.direction === 'desc' ? 'desc' : 'asc';
      }

      const records = await freshdeskClient.get<Record<string, unknown>[]>(config.listPath, {
        token,
        ...connOpts,
        params,
      });
      checkItems(records);
      return { records, hasMore: records.length >= MAX_PAGE_SIZE };
    };
    const readNextListPage = () => readListPage({}, currentPage);
    const readTickets =
      entity === 'Tickets' ? createTicketReader(readListPage, orderBy) : undefined;

    const readPage = async (): Promise<IRecordPage<Record<string, unknown>>> => {
      let items: Record<string, unknown>[];
      let hasMore: boolean;

      if (serverQuery) {
        if (currentPage > MAX_SEARCH_PAGES) {
          throw new FreshdeskRecordError(
            `Freshdesk gives at most ${MAX_SEARCH_PAGES * SEARCH_PAGE_SIZE} records for a query, and more match: ` +
              'use a narrower filter or a limit'
          );
        }

        const response = await freshdeskClient.get<{
          total: number;
          results: Record<string, unknown>[];
        }>(config.searchPath, {
          token,
          ...connOpts,
          params: {
            query: `"${serverQuery}"`,
            page: String(currentPage),
          },
        });

        items = response?.results;
        hasMore =
          items?.length > 0 &&
          (typeof response.total === 'number'
            ? currentPage * SEARCH_PAGE_SIZE < response.total
            : items.length >= SEARCH_PAGE_SIZE);
      } else {
        ({ records: items, hasMore } = await (readTickets ?? readNextListPage)());
      }

      checkItems(items);
      currentPage++;

      const records = items.map((item) => transformEntityToRecord(item, entity));
      // Apply client-side filter if needed
      return { records: clientFilter ? records.filter(clientFilter) : records, hasMore };
    };
    const readBlock = createBlockReader(FreshdeskRecordError, limit, readPage);

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      try {
        const records = await readBlock(blockSize);
        return records && mapObjectToColumnFormat(records);
      } catch (error) {
        if (error instanceof FreshdeskRecordError) {
          throw error;
        }
        throw new FreshdeskRecordError(`Failed to search records: ${error}`);
      }
    };

    return get_records;
  } catch (error) {
    if (error instanceof FreshdeskRecordError) {
      throw error;
    }
    throw new FreshdeskRecordError(`Failed to initialize search for table ${tablePath}: ${error}`);
  }
};
