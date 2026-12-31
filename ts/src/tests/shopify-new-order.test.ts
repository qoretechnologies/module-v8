// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import shopify from '../apps/shopify';
import { EShopifyOrderStatus } from '../apps/shopify/triggers/new-order.trigger';
import { day, IListedTrigger, runListedTrigger, up } from './utils/listed-trigger';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the test fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

const fetchBefore = global.fetch;

afterEach(() => {
  global.fetch = fetchBefore;
});

describe('Shopify "New order"', () => {
  let filters: (string | undefined)[] = [];

  const service = (orderStatus?: string): IListedTrigger => ({
    app: shopify as never,
    trigger: 'shopify-new-order-trigger',
    options: { orderStatus },
    item: (n) => ({ id: `gid://shopify/Order/${n}`, createdAt: day(n) }),
    key: 'id',
    id: String,
    serve: (listing) => {
      const fetch = async (_url: unknown, init?: RequestInit) => {
        const { query } = JSON.parse(String(init?.body)) as { query: string };
        const args = String(/orders\(([^)]*)\)/.exec(query)?.[1]);
        filters.push(/query: "([^"]*)"/.exec(args)?.[1]);
        const { items } = listing.page(50, undefined, 'newest');
        return Response.json({ data: { orders: { edges: items.map((node) => ({ node })) } } });
      };
      Object.assign(global, { fetch });
    },
  });

  beforeEach(() => {
    filters = [];
  });

  it.each([
    [EShopifyOrderStatus.OPEN, 'status:open'],
    [EShopifyOrderStatus.CLOSED, 'status:closed'],
    [EShopifyOrderStatus.CANCELLED, 'status:cancelled'],
    [EShopifyOrderStatus.FULFILLED, 'fulfillment_status:fulfilled'],
    [EShopifyOrderStatus.PAID, 'financial_status:paid'],
    [EShopifyOrderStatus.UNPAID, 'financial_status:unpaid'],
    [EShopifyOrderStatus.AUTHORIZED, 'financial_status:authorized'],
    [EShopifyOrderStatus.PENDING, 'financial_status:pending'],
    [EShopifyOrderStatus.ANY, undefined],
    [undefined, undefined],
  ])('reports the new orders with the status %s', async (orderStatus, filter) => {
    const { reported } = await runListedTrigger(service(orderStatus), [up(3), up(4), up(6)]);
    expect(reported).toEqual(['4', '5', '6']);
    expect(new Set(filters)).toEqual(new Set([filter]));
  });
});
