// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import * as constants from '../apps/shopify/helpers/constants';
import { getShopifyCurrencyAllowedValues } from '../apps/shopify/helpers/get-currency-allowed-values';

// the keys that an allowed value can have; the module refuses a list with any other
const keys = [
  'display_name',
  'short_desc',
  'desc',
  'value',
  'intent',
  'disabled',
  'metadata',
  'messages',
  'icon',
  'image',
];

describe('Shopify currency picker', () => {
  afterEach(() => jest.restoreAllMocks());

  const values = async (shop: Record<string, unknown>) => {
    jest
      .spyOn(constants, 'executeShopifyGraphQL')
      .mockResolvedValue({ data: { shop } } as Awaited<
        ReturnType<typeof constants.executeShopifyGraphQL>
      >);
    return await getShopifyCurrencyAllowedValues({} as never);
  };

  it.each([
    [
      'a shop with currencies',
      {
        currencyCode: 'EUR',
        currencySettings: {
          edges: [
            { node: { currencyCode: 'CZK', currencyName: 'Czech Koruna', enabled: true } },
            { node: { currencyCode: 'EUR', currencyName: 'Euro', enabled: true } },
          ],
        },
      },
    ],
    ['a shop without currency settings', { currencyCode: 'EUR' }],
    ['no data of the shop', {}],
  ])('has only keys of an allowed value for %s', async (_name, shop) => {
    const list = await values(shop);
    expect(list.length).toBeGreaterThan(0);
    list.forEach((value) => {
      expect(keys).toEqual(expect.arrayContaining(Object.keys(value)));
    });
  });

  it('has the currency of the shop first', async () => {
    const list = await values({
      currencyCode: 'EUR',
      currencySettings: {
        edges: [{ node: { currencyCode: 'CZK', currencyName: 'Czech Koruna', enabled: true } }],
      },
    });
    expect(list[0].value).toBe('EUR');
    expect(list[1].value).toBe('CZK');
  });
});
