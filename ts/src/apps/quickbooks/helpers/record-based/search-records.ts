/**
 * QuickBooks Search Records
 *
 * Implements iterator-based search with filtering, sorting, and offset pagination.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createPageCheck, getPageKey } from '../../../../global/helpers/record-blocks';
import { QuickbooksError } from '../../constants';
import { createQuickbooksClient, getQuickbooksErrorMessage } from '../constants';
import { buildQuickbooksCriteria, filterRecordsClientSide } from './apply-where-condition';
import {
  ENTITY_CAPABILITIES,
  getFindMethodName,
  getEntityFromQueryResponse,
  MAX_PAGE_SIZE,
  QuickbooksRecordError,
  validateEntityType,
} from './constants';

/**
 * Search for QuickBooks records with filtering, sorting, and pagination.
 * Returns an iterator function that yields batches of records in column format.
 */
export const searchQuickbooksRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  const { token, realm_id, instance_type } = getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'realm_id', 'instance_type'],
    ErrorClass: QuickbooksError,
  });

  const tableName = opts?.table;
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tableName) {
    throw new QuickbooksRecordError('Table name is required in opts.table');
  }

  const entityType = validateEntityType(tableName);
  const capabilities = ENTITY_CAPABILITIES[entityType];

  if (!capabilities.query) {
    throw new QuickbooksRecordError(`Entity type ${entityType} does not support querying`);
  }

  try {
    const client = createQuickbooksClient({ token, realm_id, instance_type });

    // Build server-side criteria + optional client-side filter from WHERE
    const { criteria, clientSideFilter } = buildQuickbooksCriteria(where);

    // Build sort configuration
    const orderBy = opts?.orderBy as { field: string; direction?: string } | undefined;

    let offset = 0;
    let totalReturned = 0;
    let hasMore = true;
    const checkPage = createPageCheck(QuickbooksRecordError);
    // records that match and that did not fit into the last block
    let leftover: Record<string, unknown>[] = [];

    const get_records: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
      const wanted = Math.min(blockSize || MAX_PAGE_SIZE, limit - totalReturned);
      if (wanted <= 0) {
        return null;
      }

      while (leftover.length < wanted && hasMore) {
        try {
          // the limit is for the records that match: with a condition, the service returns others too
          const pageSize = clientSideFilter
            ? MAX_PAGE_SIZE
            : Math.min(MAX_PAGE_SIZE, wanted - leftover.length);

          // Build QueryInput for the find method
          const queryInput: Record<string, unknown> = {
            limit: pageSize,
            offset,
            fetchAll: false,
          };

          // Add filter criteria
          if (criteria.length > 0) {
            queryInput.items = criteria;
          }

          // Add sort
          if (orderBy?.field) {
            const direction = orderBy.direction === 'desc' ? 'desc' : 'asc';
            queryInput[direction] = orderBy.field;
          }

          // Call find method dynamically (e.g., findCustomers, findInvoices)
          const findMethod = getFindMethodName(entityType);
          const response = await (client as unknown as Record<string, Function>)[findMethod](queryInput);

          const entities = getEntityFromQueryResponse(response, entityType) as Record<string, unknown>[];

          if (entities.length > 0) {
            checkPage(getPageKey(entities));
          }
          offset += entities.length;

          // Check if there are more records
          const queryResponse = response?.QueryResponse as { totalCount?: number } | undefined;
          const totalCount = queryResponse?.totalCount;
          if (
            (typeof totalCount === 'number' && totalCount > 0 && offset >= totalCount) ||
            entities.length < pageSize
          ) {
            hasMore = false;
          }

          leftover = leftover.concat(
            clientSideFilter ? filterRecordsClientSide(entities, clientSideFilter) : entities
          );
        } catch (error) {
          if (error instanceof QuickbooksError || error instanceof QuickbooksRecordError) {
            throw error;
          }
          throw new QuickbooksRecordError(
            `Failed to search ${entityType} records: ${getQuickbooksErrorMessage(error)}`
          );
        }
      }

      const records = leftover.slice(0, wanted);
      leftover = leftover.slice(wanted);
      totalReturned += records.length;

      return records.length > 0 ? mapObjectToColumnFormat(records) : null;
    };

    return get_records;
  } catch (error) {
    if (error instanceof QuickbooksError || error instanceof QuickbooksRecordError) {
      throw error;
    }
    throw new QuickbooksRecordError(
      `Failed to initialize search for ${entityType}: ${getQuickbooksErrorMessage(error)}`
    );
  }
};
