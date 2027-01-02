/**
 * Shopify Create Records
 *
 * Creates new Shopify products (records).
 * Products are created sequentially as Shopify doesn't support batch creation.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { TQoreCreateRecordsFunction } from '@qoretechnologies/ts-toolkit';
import {
  getQoreContextRequiredValues,
  mapColumnFormatToObject,
  mapObjectToColumnFormat,
} from '../../../../global/helpers';
import { isUsableCreatedId, RecordCreation } from '../../../../global/helpers/record-creation';
import { createShopifyClient } from '../constants';
import {
  extractNumericId,
  PRODUCT_FIELDS_FRAGMENT,
  ShopifyRecordError,
  transformProductToRecord,
  transformRecordToProductInput,
  TShopifyProduct,
  TShopifyRecordType,
} from './constants';

/**
 * Create new products in Shopify.
 * Accepts records in column format and returns created records in column format.
 */
export const createShopifyRecords: TQoreCreateRecordsFunction = async (ctx, records, opts) => {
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

  try {
    // Convert column format to array of records
    const recordsArray = mapColumnFormatToObject(records);
    const createdRecords: Record<string, unknown>[] = [];

    // Create products sequentially (Shopify doesn't support batch create)
    const creation = new RecordCreation(tableName, recordsArray.length);
    for (const [index, record] of recordsArray.entries()) {
      const place = index + 1;
      let stage: 'prepare' | 'send' | 'created' = 'prepare';
      try {
        const { productInput, metafieldInputs } = transformRecordToProductInput(record);

        // Ensure title is present
        if (!productInput.title) {
          throw new ShopifyRecordError('Product title is required');
        }

        // Add metafields to product input if present
        if (metafieldInputs.length > 0) {
          productInput.metafields = metafieldInputs.map((mf) => ({
            namespace: mf.namespace,
            key: mf.key,
            value: mf.value,
            type: mf.type,
          }));
        }

        // Create the product using GraphQL mutation
        const createMutation = `
        mutation productCreate($input: ProductInput!) {
          productCreate(input: $input) {
            product {
              ${PRODUCT_FIELDS_FRAGMENT}
            }
            userErrors {
              field
              message
            }
          }
        }
      `;

        // Keep the HTTP status that the general GraphQL helper drops.
        const client = createShopifyClient(ctx as Parameters<typeof createShopifyClient>[0]);
        stage = 'send';
        const response = await client.request(createMutation, {
          variables: { input: productInput },
        });
        const result = response.data?.productCreate;
        const product = result?.product as TShopifyProduct | undefined;
        if (typeof product?.id === 'string' && isUsableCreatedId(product.id)) {
          creation.created(place, extractNumericId(product.id));
          stage = 'created';
          if (response.errors || result.userErrors?.length) {
            creation.afterwards('Shopify returned errors with the created product');
          } else {
            createdRecords.push(transformProductToRecord(product));
          }
        } else if (response.errors) {
          const { networkStatusCode: status, message } = response.errors;
          if (status && status >= 400 && status < 500 && status !== 408) {
            creation.refused(place, message);
          } else {
            creation.notConfirmed(place, message);
          }
        } else if (
          !product &&
          Array.isArray(result?.userErrors) &&
          result.userErrors.length &&
          result.userErrors.every(
            (e: { message?: unknown }) => typeof e?.message === 'string' && e.message.trim()
          )
        ) {
          creation.refused(
            place,
            result.userErrors.map((e: { message: string }) => e.message).join('; ')
          );
        } else {
          creation.notConfirmed(place, 'the answer does not give the ID of the product');
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (stage === 'created') {
          creation.afterwards('reading the created product failed: ' + reason);
        } else if (stage === 'prepare') {
          creation.refused(place, reason);
        } else {
          creation.notConfirmed(place, reason);
        }
      }
      if (creation.failed) break;
    }
    creation.finish(ShopifyRecordError);

    return mapObjectToColumnFormat(createdRecords);
  } catch (error) {
    if (error instanceof ShopifyRecordError) {
      throw error;
    }

    throw new ShopifyRecordError(`Failed to create records: ${error}`);
  }
};
