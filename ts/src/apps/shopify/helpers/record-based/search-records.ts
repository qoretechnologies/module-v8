/**
 * Shopify Search Records
 *
 * Implements iterator-based search for Shopify products with filtering and pagination.
 * Products are the "records" in the Shopify record-based context.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import {
  TQoreSearchRecordsFunction,
  TQoreSearchRecordsIterator,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues, mapObjectToColumnFormat } from '../../../../global/helpers';
import { createBlockReader } from '../../../../global/helpers/record-blocks';
import { executeShopifyGraphQL } from '../constants';
import { convertWhereToShopifyQuery } from './apply-where-condition';
import {
  MAX_PAGE_SIZE,
  PRODUCT_FIELDS_FRAGMENT,
  ShopifyRecordError,
  transformProductToRecord,
  TShopifyProduct,
  TShopifyRecordType,
} from './constants';

/**
 * Search for Shopify products (records) with filtering and pagination.
 * Returns an iterator function that yields batches of records in column format.
 */
export const searchShopifyRecords: TQoreSearchRecordsFunction = async (ctx, where, opts) => {
  getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'shop'] as const,
    ErrorClass: ShopifyRecordError,
  });

  const tableName = opts?.table as TShopifyRecordType | undefined;
  // without a limit, all matching products are returned
  const limit = (opts?.limit as number | undefined) ?? Infinity;

  if (!tableName) {
    throw new ShopifyRecordError('Table name is required in opts.table');
  }

  if (tableName !== 'Products') {
    throw new ShopifyRecordError(`Unknown table: ${tableName}. Available tables: Products`);
  }

  // Convert WHERE condition to Shopify query string
  const queryString = convertWhereToShopifyQuery(where);

  // Get orderBy options
  const orderBy = opts?.orderBy as { field: string; direction?: string } | undefined;
  const supportedSortKeys = ['TITLE', 'PRODUCT_TYPE', 'VENDOR', 'UPDATED_AT', 'CREATED_AT', 'BEST_SELLING', 'INVENTORY_TOTAL', 'ID'];
  const sortKey = orderBy?.field || 'TITLE';

  if (orderBy?.field && !supportedSortKeys.includes(orderBy.field)) {
    throw new ShopifyRecordError(
      `Unsupported sort field: ${orderBy.field}. Supported fields: ${supportedSortKeys.join(', ')}`
    );
  }

  const reverse = orderBy?.direction === 'desc';

  let cursor: string | null = null;

  /** Reads the next page of products */
  const readPage = async () => {
    const cursorParam = cursor ? `, after: "${cursor}"` : '';
    const queryParam = queryString ? `, query: "${queryString}"` : '';

    const graphqlQuery = `
      query {
        products(
          first: ${Math.min(limit, MAX_PAGE_SIZE)}
          sortKey: ${sortKey}
          reverse: ${reverse}
          ${cursorParam}
          ${queryParam}
        ) {
          edges {
            node {
              ${PRODUCT_FIELDS_FRAGMENT}
            }
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }
    `;

    const response = await executeShopifyGraphQL(
      ctx as Parameters<typeof executeShopifyGraphQL>[0],
      graphqlQuery
    );

    const products = response.data?.products;

    if (!products) {
      throw new ShopifyRecordError('The answer has no products');
    }

    const { hasNextPage, endCursor } = products.pageInfo;
    if (hasNextPage && (!endCursor || endCursor === cursor)) {
      throw new ShopifyRecordError('The answer says that more products follow, but not where');
    }
    cursor = endCursor;

    const records = products.edges.map((edge: { node: TShopifyProduct }) =>
      transformProductToRecord(edge.node)
    );
    return { records, hasMore: hasNextPage };
  };
  const readBlock = createBlockReader<Record<string, unknown>>(ShopifyRecordError, limit, readPage);

  const getRecords: TQoreSearchRecordsIterator = async (_ctx, blockSize) => {
    const records = await readBlock(blockSize);
    return records && mapObjectToColumnFormat(records);
  };

  return getRecords;
};
