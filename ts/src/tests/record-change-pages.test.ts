// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { deleteAsanaRecords } from '../apps/asana/helpers/record-based/delete-records';
import { updateAsanaRecords } from '../apps/asana/helpers/record-based/update-records';
import { deleteHubspotRecords } from '../apps/hubspot/helpers/record-based/delete-records';
import { updateHubspotRecords } from '../apps/hubspot/helpers/record-based/update-records';
import { deleteMondayRecords } from '../apps/monday/helpers/record-based/delete-records';
import { updateMondayRecords } from '../apps/monday/helpers/record-based/update-records';
import { deleteShopifyRecords } from '../apps/shopify/helpers/record-based/delete-records';
import { updateShopifyRecords } from '../apps/shopify/helpers/record-based/update-records';
import { deleteZendeskRecords } from '../apps/zendesk/helpers/record-based/delete-records';
import { updateZendeskRecords } from '../apps/zendesk/helpers/record-based/update-records';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());
beforeEach(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(() => undefined);
  }
});
afterEach(() => jest.restoreAllMocks());

const context: any = {
  conn_opts: { token: 'made-up', shop: 'made-up', url: 'https://made-up.zendesk.com' },
};
const equals = (field: string, value: unknown): any => ({
  exp: '==',
  args: [
    { type_code: 'field reference', field },
    { type_code: 'value', value },
  ],
});

interface IApp {
  update: (...args: any[]) => Promise<any>;
  remove: (...args: any[]) => Promise<any>;
  table: string;
  where?: unknown;
  set: object;
  /** the number of records on a page */
  size: number;
  /** whether a request reads a page of the records */
  lists: (url: string, body: string) => boolean;
  /** a page with these records; "position" is the one of the next page, if the service says that there is one */
  page: (ids: string[], position?: string | null) => object;
  /** an answer that has no list of records, and the error that it gives */
  noList: object;
  noListError: string;
  /** the answer to the other requests */
  other: (url: string, body: string) => object;
  /** the requests that change records */
  changes: RegExp;
  /** the list as the error names it */
  label: string;
}

const apps: Record<string, IApp> = {
  HubSpot: {
    update: updateHubspotRecords,
    remove: deleteHubspotRecords,
    table: 'contacts',
    set: { firstname: 'changed' },
    size: 2,
    lists: (url) => url.endsWith('/search'),
    page: (ids, position) => ({
      results: ids.map((id) => ({ id, properties: {} })),
      ...(position && { paging: { next: { after: position } } }),
    }),
    noList: {},
    noListError: 'The answer has no list of records',
    // a change gives the changed records; the list of the custom objects is empty
    other: (url, body) => ({ results: url.includes('/batch/') ? JSON.parse(body).inputs : [] }),
    changes: /\/batch\/(update|archive) /,
    label: 'HubSpot, records',
  },
  Monday: {
    update: updateMondayRecords,
    remove: deleteMondayRecords,
    table: 'Board',
    set: { text: 'changed' },
    size: 2,
    lists: (_url, body) => body.includes('items_page'),
    page: (ids, position) => ({
      data: {
        boards: [{ items_page: { cursor: position ?? null, items: ids.map((id) => ({ id })) } }],
      },
    }),
    noList: { data: { boards: [{ items_page: { cursor: null } }] } },
    noListError: 'Monday returned no items page',
    other: (_url, body) => ({
      data: body.includes('mutation_')
        ? Object.fromEntries((body.match(/item_id: \d+/g) ?? []).map((id) => [id, { id }]))
        : {
            boards: [
              { id: '1', name: 'Board', type: 'board', columns: [{ id: 'text', type: 'text' }] },
            ],
          },
    }),
    changes: /delete_item|change_multiple_column_values/,
    label: 'Monday, items',
  },
  Shopify: {
    update: updateShopifyRecords,
    remove: deleteShopifyRecords,
    table: 'Products',
    where: equals('title', 'x'),
    set: { vendor: 'changed' },
    size: 2,
    lists: (_url, body) => body.includes('products('),
    page: (ids, position) => ({
      data: {
        products: {
          edges: ids.map((id) => ({ node: { id: `gid://shopify/Product/${id}`, title: 'x' } })),
          pageInfo: { hasNextPage: position !== undefined, endCursor: position ?? null },
        },
      },
    }),
    noList: { data: {} },
    noListError: 'The answer has no products',
    other: () => ({
      data: {
        productUpdate: { product: { id: '1' }, userErrors: [] },
        productDelete: { deletedProductId: '1', userErrors: [] },
      },
    }),
    changes: /productUpdate\(|productDelete\(/,
    label: 'Shopify, products',
  },
  Zendesk: {
    update: updateZendeskRecords,
    remove: deleteZendeskRecords,
    table: 'own_object',
    set: { name: 'changed' },
    size: 2,
    lists: (url) => url.includes('/records/search'),
    page: (ids, position) => ({
      custom_object_records: ids.map((id) => ({ id })),
      meta: { has_more: position !== undefined, after_cursor: position ?? undefined },
    }),
    noList: { meta: { has_more: false } },
    noListError: 'The answer has no list of records',
    other: () => ({}),
    changes: /^(PATCH|DELETE) /,
    label: 'Zendesk, records of a custom object',
  },
  // it has no positions: each search asks for the tasks from the creation time of the last one on
  Asana: {
    update: updateAsanaRecords,
    remove: deleteAsanaRecords,
    table: 'Workspace|Project',
    where: equals('completed', true),
    set: { name: 'changed' },
    size: 100,
    lists: (url) => url.includes('/tasks/search'),
    page: (ids) => ({
      data: ids.map((gid) => ({ gid, created_at: new Date(Number(gid) * 1000).toISOString() })),
    }),
    noList: {},
    noListError: 'The answer has no list of tasks',
    other: (url) => ({
      data: url.includes('/custom_fields')
        ? []
        : url.includes('/projects')
          ? [{ gid: 'p', name: 'Project' }]
          : [{ gid: 'w', name: 'Workspace' }],
    }),
    changes: /^(PUT|DELETE) /,
    label: 'Asana gives at most 100 tasks with the same creation time',
  },
};

/** The records of a page: whole numbers that no other part of a request has */
const idsOf = (page: number, count: number) =>
  Array.from({ length: count }, (_, n) => String(50_000 + page * 1000 + n));

/** Runs a change against a service that gives these pages one after the other */
const change = async (
  { update, remove, table, where, set, lists, other, changes }: IApp,
  operation: string,
  pages: object[]
) => {
  let read = 0;
  const { result, error, writes } = await service.run(
    {
      answer: (_method, url, body) =>
        lists(url, body) ? pages[Math.min(read++, pages.length - 1)] : other(url, body),
    },
    () =>
      operation === 'update'
        ? update(context, set, where, { table })
        : remove(context, where, { table })
  );
  const changed = writes
    .filter((key) => changes.test(key))
    .flatMap((key) => key.match(/\b5\d{4}\b/g));
  return { result, error, read, changed };
};

const rows = Object.entries(apps).flatMap(([name, app]) =>
  ['update', 'delete'].map((operation): [string, string, IApp] => [name, operation, app])
);

describe.each(rows)('%s: %s of the records of a table', (name, operation, app) => {
  const { size, page, label, noList, noListError } = app;

  it('changes the records of every page once', async () => {
    const pages = [page(idsOf(0, size), 'p'), page(idsOf(1, size), 'q'), page(idsOf(2, 1))];
    const { result, error, read, changed } = await change(app, operation, pages);
    expect(error).toBeUndefined();
    expect(read).toBe(3);
    expect(changed).toEqual([...idsOf(0, size), ...idsOf(1, size), ...idsOf(2, 1)]);
    expect(result).toBe(2 * size + 1);
  });

  it('changes a record once that is on two pages', async () => {
    const [first, next] = [idsOf(0, size), idsOf(1, size - 1)];
    const pages = [page(first, 'p'), page([first[size - 1], ...next], 'q'), page(idsOf(2, 1))];
    const { result, error, changed } = await change(app, operation, pages);
    expect(error).toBeUndefined();
    expect(changed).toEqual([...first, ...next, ...idsOf(2, 1)]);
    expect(result).toBe(2 * size);
  });

  it('changes nothing if a later answer has no list of records', async () => {
    const { error, read, changed } = await change(app, operation, [
      page(idsOf(0, size), 'p'),
      noList,
    ]);
    expect(error?.message).toContain(noListError);
    expect(read).toBe(2);
    expect(changed).toEqual([]);
  });

  it('changes nothing if the service gives the same page again', async () => {
    const again = page(idsOf(0, size), 'p');
    const { error, read, changed } = await change(app, operation, [again, again, again, page([])]);
    expect(error?.message).toContain(label);
    expect(read).toBe(2);
    expect(changed).toEqual([]);
  });

  if (name !== 'Asana') {
    it('changes nothing if the service gives the position of an earlier page', async () => {
      const pages = ['p', 'q', 'p', 'q', undefined].map((position, n) =>
        page(idsOf(n, size), position)
      );
      const { error, read, changed } = await change(app, operation, pages);
      expect(error?.message).toContain(`${label}: The list is incomplete`);
      expect(read).toBe(3);
      expect(changed).toEqual([]);
    });
  }

  if (name === 'Shopify' || name === 'Zendesk') {
    it('changes nothing if the service does not say where the next page starts', async () => {
      const pages = [page(idsOf(0, size), null), page(idsOf(1, size))];
      const { error, read, changed } = await change(app, operation, pages);
      expect(error?.message).toContain(`${label}: The list is incomplete`);
      expect(read).toBe(1);
      expect(changed).toEqual([]);
    });
  }
});
