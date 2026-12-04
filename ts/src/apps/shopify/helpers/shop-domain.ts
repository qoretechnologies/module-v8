// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { getHostNamePart } from '../../../global/helpers/host-name';

const SHOPIFY_DOMAIN_SUFFIX = '.myshopify.com';
// a Shopify store name, as in "mystore.myshopify.com": letters, digits and hyphens, not starting or ending with one
const SHOPIFY_STORE_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i;

/**
 * Returns the store name that a connection's "shop" option names: the store name alone ("mystore") or the store's
 * domain ("mystore.myshopify.com"), with or without "https://" and a trailing "/"
 *
 * @throws Error naming the option and the expected forms when the value is not a store name
 */
export const getShopifyStoreName = (shop: unknown): string =>
  getHostNamePart('shop', shop, SHOPIFY_DOMAIN_SUFFIX, SHOPIFY_STORE_NAME);

/** Returns the Admin API domain of the store that a connection's "shop" option names */
export const getShopifyStoreDomain = (shop: unknown): string =>
  getShopifyStoreName(shop) + SHOPIFY_DOMAIN_SUFFIX;
