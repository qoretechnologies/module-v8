// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import * as adminApiClient from '@shopify/admin-api-client';
import { createShopifyClient, ShopifyError } from '../apps/shopify/helpers/constants';
import { getShopifyStoreDomain, getShopifyStoreName } from '../apps/shopify/helpers/shop-domain';

jest.mock('@shopify/admin-api-client', () => ({
  createAdminApiClient: jest.fn(() => ({ request: jest.fn() })),
}));

describe('Shopify store names', () => {
  afterEach(() => jest.clearAllMocks());

  it.each([
    ['kestrel-home', 'kestrel-home'],
    ['kestrel-home.myshopify.com', 'kestrel-home'],
    ['Kestrel-Home.MyShopify.com', 'Kestrel-Home'],
    ['https://kestrel-home.myshopify.com', 'kestrel-home'],
    ['https://kestrel-home.myshopify.com/', 'kestrel-home'],
    ['HTTP://kestrel-home.myshopify.com//', 'kestrel-home'],
    ['  kestrel-home.myshopify.com  ', 'kestrel-home'],
    ['store2', 'store2'],
  ])('accepts %j as the store %j', (value, name) => {
    expect(getShopifyStoreName(value)).toBe(name);
    expect(getShopifyStoreDomain(value)).toBe(`${name}.myshopify.com`);
  });

  it.each([
    [''],
    ['   '],
    ['.myshopify.com'],
    ['https://'],
    ['kestrel home'],
    ['-kestrel'],
    ['kestrel-'],
    ['kestrel.example.com'],
    ['evil.example/x?'],
    ['user@evil.example'],
    ['kestrel-home.myshopify.com/admin'],
    ['kestrel-home.myshopify.com:443'],
    ['kestrel-home.myshopify.com.evil.example'],
    [undefined],
    [42],
  ])('refuses %j with a message naming the option and the expected forms', (value) => {
    expect(() => getShopifyStoreName(value)).toThrow(
      /connection option "shop" has the value .*, which is not a host name; enter the name alone \(for example "mystore"\) or the complete host name \(for example "mystore\.myshopify\.com"\)/
    );
  });

  it('builds the Admin API client for the store domain whichever form the connection holds', () => {
    for (const shop of [
      'kestrel-home',
      'kestrel-home.myshopify.com',
      'https://kestrel-home.myshopify.com/',
    ]) {
      createShopifyClient({ conn_opts: { shop, token: 'synthetic-token' } } as any);
    }
    const create = adminApiClient.createAdminApiClient as jest.Mock;
    expect(create).toHaveBeenCalledTimes(3);
    for (const [options] of create.mock.calls) {
      expect(options).toMatchObject({
        storeDomain: 'kestrel-home.myshopify.com',
        accessToken: 'synthetic-token',
      });
    }
  });

  it('refuses a connection whose shop is not a store before building a client', () => {
    expect(() =>
      createShopifyClient({
        conn_opts: { shop: 'evil.example/x?', token: 'synthetic-token' },
      } as any)
    ).toThrow(ShopifyError);
    expect(adminApiClient.createAdminApiClient).not.toHaveBeenCalled();
    // a missing option is still reported as missing
    expect(() => createShopifyClient({ conn_opts: { token: 'synthetic-token' } } as any)).toThrow(
      /Missing required connection options: shop/
    );
  });
});
