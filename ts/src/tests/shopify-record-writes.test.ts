// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createShopifyRecords } from '../apps/shopify/helpers/record-based/create-records';
import { ShopifyRecordError } from '../apps/shopify/helpers/record-based/constants';
import { expectCreation, getWriteCases, isRefused, StoredRecords } from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context = { conn_opts: { token: 'invented', shop: 'stand-in.myshopify.com' } };
const opts = { table: 'Products' };

const create = async (names: string[], scenario: IScenario = {}) => {
  const stored = new StoredRecords();
  const outcome = await service.run(
    {
      reply: (method, url, body) => {
        if (method !== 'POST' || !url.includes('graphql')) return undefined;
        const name = JSON.parse(body).variables.input.title;
        if (isRefused(name))
          return {
            status: 200,
            body: {
              data: {
                productCreate: {
                  product: null,
                  userErrors: [{ field: ['title'], message: 'invalid title' }],
                },
              },
            },
          };
        const id = stored.add(name);

        return {
          status: 200,
          body: {
            data: {
              productCreate: {
                product: { id: 'gid://shopify/Product/' + id, title: name },
                userErrors: [],
              },
            },
          },
        };
      },
      ...scenario,
    },
    () =>
      createShopifyRecords(
        context as Parameters<typeof createShopifyRecords>[0],
        { title: names },
        opts
      )
  );

  return { ...outcome, stored };
};

it.each(getWriteCases(1))('%s', async (_label, names) => {
  const outcome = await create(names);
  expectCreation(outcome, names, outcome.stored, 1);
  const first = names.findIndex(isRefused);
  expect(outcome.writes).toHaveLength(first < 0 ? names.length : first + 1);
});

it('keeps earlier IDs when the next request is refused', async () => {
  const { error, writes } = await create(['first', 'second', 'third'], {
    write: (n) => (n === 2 ? 400 : 200),
  });
  expect(writes).toHaveLength(2);
  expect(error).toBeInstanceOf(ShopifyRecordError);
  expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2, 3] });
  expect(error?.message).toContain('refused: 2');
});

it.each([500, 408, 'garble', 'close', 'empty'] as const)(
  'leaves record 2 uncertain after %s',
  async (status) => {
    const { error, writes } = await create(['first', 'second', 'third'], {
      write: (n) => (n === 2 ? status : 200),
    });
    expect(writes).toHaveLength(2);
    expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [3] });
    expect(error?.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
  }
);

it.each([
  {},
  { data: { productCreate: { product: { title: 'item' } } } },
  { errors: [{ message: 'internal error' }] },
  { data: { productCreate: { product: { id: [] } } } },
])('does not claim a creation or refusal for %j', async (body) => {
  const { error, writes } = await create(['item', 'unsent'], {
    reply: () => ({ status: 200, body }),
  });
  expect(writes).toHaveLength(1);
  expect(error).toMatchObject({ created: [], not_created: [2] });
  expect(error?.message).toContain('may have been created');
});

it('stops before sending a product without a title', async () => {
  const { error, writes } = await create(['first', '', 'third']);
  expect(writes).toHaveLength(1);
  expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2, 3] });
  expect(error?.message).toContain('Product title is required');
});

it('keeps the ID if the mutation gives a product and a field error', async () => {
  const { error, writes } = await create(['first', 'second'], {
    reply: () => ({
      status: 200,
      body: {
        data: {
          productCreate: {
            product: { id: 'gid://shopify/Product/7' },
            userErrors: [{ message: 'invalid field' }],
          },
        },
      },
    }),
  });
  expect(writes).toHaveLength(1);
  expect(error).toMatchObject({ created: [{ record: 1, id: '7' }], not_created: [2] });
  expect(error?.message).toContain('afterwards: invalid field');
});

it('includes GraphQL errors and userErrors field/message pairs when a product ID and errors are returned together', async () => {
  const { error, writes } = await create(['first', 'second'], {
    reply: () => ({
      status: 200,
      body: {
        data: {
          productCreate: {
            product: { id: 'gid://shopify/Product/7' },
            userErrors: [
              { field: ['metafields', '0', 'value'], message: 'Value is invalid' },
              { field: ['title'], message: 'Too long' },
            ],
          },
        },
        errors: [{ message: 'Access denied for metafields' }],
      },
    }),
  });
  expect(writes).toHaveLength(1);
  expect(error).toBeInstanceOf(ShopifyRecordError);
  expect(error).toMatchObject({ created: [{ record: 1, id: '7' }], not_created: [2] });
  expect(error?.message).toContain('afterwards:');
  expect(error?.message).toContain('Access denied for metafields');
  expect(error?.message).toContain('metafields.0.value: Value is invalid');
  expect(error?.message).toContain('title: Too long');
});
