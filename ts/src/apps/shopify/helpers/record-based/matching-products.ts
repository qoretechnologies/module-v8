// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreSearchRecordsWhereConditions } from '@qoretechnologies/ts-toolkit';
import { nextListPosition } from '../../../../global/helpers/list-position';
import { executeShopifyGraphQL } from '../constants';
import { convertWhereToShopifyQuery, filterRecordsClientSide } from './apply-where-condition';
import {
  MAX_PAGE_SIZE,
  PRODUCT_FIELDS_FRAGMENT,
  ShopifyRecordError,
  transformProductToRecord,
  TShopifyProduct,
} from './constants';

/**
 * Gives every product that matches the condition, for an update or a delete.  A list that cannot be read to its end is
 * an error, so nothing is changed then.
 */
export const getMatchingShopifyProducts = async (
  context: Parameters<typeof executeShopifyGraphQL>[0],
  where: TQoreSearchRecordsWhereConditions | undefined
): Promise<Record<string, unknown>[]> => {
  const queryString = convertWhereToShopifyQuery(where);
  // a product can come again if the list changes between two pages
  const products = new Map<string, TShopifyProduct>();
  const seen = new Set<string>();
  let cursor: string | undefined;

  do {
    const response = await executeShopifyGraphQL(
      context,
      `
      query {
        products(
          first: ${MAX_PAGE_SIZE}
          ${cursor ? `, after: "${cursor}"` : ''}
          ${queryString ? `, query: "${queryString}"` : ''}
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
    `
    );

    const page = response.data?.products;

    if (!page) {
      throw new ShopifyRecordError('The answer has no products');
    }

    page.edges.forEach(({ node }: { node: TShopifyProduct }) => products.set(node.id, node));
    cursor = page.pageInfo.hasNextPage
      ? nextListPosition(page.pageInfo.endCursor, seen, 'Shopify, products')
      : undefined;
  } while (cursor);

  // the search of the service can find more than the condition says
  return filterRecordsClientSide([...products.values()].map(transformProductToRecord), where);
};
