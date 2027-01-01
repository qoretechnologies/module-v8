/**
 * Shopify Delete Records
 *
 * Deletes Shopify products (records) that match WHERE conditions.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreDeleteRecordsFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { executeShopifyGraphQL } from '../constants';
import { buildGlobalId, ShopifyRecordError, TShopifyRecordType } from './constants';
import { getMatchingShopifyProducts } from './matching-products';

/**
 * Delete products matching WHERE conditions.
 * Returns the count of deleted records.
 *
 * WARNING: This operation is irreversible. A WHERE condition is required
 * to prevent accidental deletion of all products.
 */
export const deleteShopifyRecords: TQoreDeleteRecordsFunction = async (ctx, where, opts) => {
  getQoreContextRequiredValues({
    context: ctx,
    connectionFields: ['token', 'shop'] as const,
    ErrorClass: ShopifyRecordError,
  });

  const tableName = opts?.table as TShopifyRecordType | undefined;

  if (!tableName) {
    throw new ShopifyRecordError('Table name is required in opts.table');
  }

  if (tableName !== 'Products') {
    throw new ShopifyRecordError(`Unknown table: ${tableName}. Available tables: Products`);
  }

  // Require WHERE condition to prevent accidental mass deletion
  if (!where) {
    throw new ShopifyRecordError(
      'WHERE condition is required for delete operation to prevent accidental deletion of all products'
    );
  }

  try {
    // Every matching product is known before the first one is changed
    const matchingRecords = await getMatchingShopifyProducts(
      ctx as Parameters<typeof executeShopifyGraphQL>[0],
      where
    );

    if (matchingRecords.length === 0) {
      return 0;
    }

    // Delete each matching product
    let deletedCount = 0;

    for (const record of matchingRecords) {
      const productId = record.id as string;
      const globalId = buildGlobalId(productId, 'Product');

      // Delete the product using GraphQL mutation
      const deleteMutation = `
        mutation productDelete($input: ProductDeleteInput!) {
          productDelete(input: $input) {
            deletedProductId
            userErrors {
              field
              message
            }
          }
        }
      `;

      try {
        const response = await executeShopifyGraphQL(
          ctx as Parameters<typeof executeShopifyGraphQL>[0],
          deleteMutation,
          { input: { id: globalId } }
        );

        const result = response.data?.productDelete;

        if (result?.userErrors?.length > 0) {
          console.error(`Failed to delete product ${productId}:`, result.userErrors);
          continue;
        }

        if (result?.deletedProductId) {
          deletedCount++;
        }
      } catch (error) {
        console.error(`Failed to delete product ${productId}:`, error);
        // Continue with other products
      }
    }

    return deletedCount;
  } catch (error) {
    if (error instanceof ShopifyRecordError) {
      throw error;
    }

    throw new ShopifyRecordError(`Failed to delete records: ${error}`);
  }
};
