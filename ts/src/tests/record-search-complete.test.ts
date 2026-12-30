// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { searchAirtableRecords } from '../apps/airtable/helpers/record-based/search-records';
import { asanaClient } from '../apps/asana/client';
import * as asanaConstants from '../apps/asana/helpers/record-based/constants';
import { searchAsanaRecords } from '../apps/asana/helpers/record-based/search-records';
import { freshdeskClient } from '../apps/freshdesk/client';
import { searchFreshdeskRecords } from '../apps/freshdesk/helpers/record-based/search-records';
import * as netsuite from '../apps/netsuite/helpers/record-based/constants';
import { searchNetsuiteRecords } from '../apps/netsuite/helpers/record-based/search-records';
import * as shopify from '../apps/shopify/helpers/constants';
import { searchShopifyRecords } from '../apps/shopify/helpers/record-based/search-records';
import * as supabase from '../apps/supabase/helpers/constants';
import { searchSupabaseRecords } from '../apps/supabase/helpers/record-based/search-records';

const context: any = {
  conn_opts: {
    token: 'fixture',
    subdomain: 'fixture',
    shop: 'fixture',
    account_id: 'fixture',
    projectId: 'fixture',
  },
};

/** The records of the service: their numbers count from 1 */
const numbers = (from: number, count: number, total: number) =>
  Array.from({ length: Math.max(0, Math.min(count, total - from)) }, (_, i) => from + i + 1);

/** Reads a search as the module does: a block with fewer records than asked for is the last one */
const read = async (search: any, options: any, blockSize = 1000, where?: any) => {
  const next = await search(context, where, options);
  const ids: number[] = [];
  for (let calls = 0; calls < 100; calls++) {
    const block = await next(context, blockSize);
    const found: number[] = (block?.id ?? block?.gid ?? []).map(Number);
    ids.push(...found);
    if (found.length < blockSize) {
      // the end stays the end
      expect(await next(context, blockSize)).toBeNull();
      return ids;
    }
  }
  throw new Error('the search does not end');
};

/** Gives every app a service with the given number of records; returns the counter of its requests */
const apps: Record<
  string,
  {
    search: any;
    options: any;
    page: number;
    lists: number;
    serve: (total: number) => jest.SpyInstance;
  }
> = {
  Freshdesk: {
    search: searchFreshdeskRecords,
    options: { table: 'Contacts' },
    page: 100,
    lists: 1,
    serve: (total) =>
      jest.spyOn(freshdeskClient, 'get').mockImplementation(async (_path: string, options: any) => {
        const size = Number(options.params.per_page);
        return numbers((Number(options.params.page) - 1) * size, size, total).map((id) => ({
          id,
        })) as any;
      }),
  },
  Asana: {
    search: searchAsanaRecords,
    options: { table: 'Workspace|Project' },
    page: 100,
    lists: 1,
    serve: (total) =>
      serveAsana(numbers(0, total, total).map((n) => ({ gid: String(n), time: n * 1000 }))),
  },
  Airtable: {
    search: searchAirtableRecords,
    options: { table: 'Base/Table' },
    page: 100,
    lists: 1,
    serve: (total) => serveAirtable(airtablePage(total)),
  },
  Shopify: {
    search: searchShopifyRecords,
    options: { table: 'Products' },
    page: 250,
    lists: 1,
    serve: (total) => serveShopify(shopifyPage(total)),
  },
  NetSuite: {
    search: searchNetsuiteRecords,
    options: { table: 'customer' },
    page: 1000,
    lists: 1,
    serve: (total) => serveNetsuite(total),
  },
  Supabase: {
    search: searchSupabaseRecords,
    options: { table: 'own' },
    page: 1000,
    lists: 1,
    serve: (total) => serveSupabase(total),
  },
};

/** NetSuite's query: pages of up to 1000 records at a multiple of their size, and at most 100000 records */
const serveNetsuite = (total: number, answer?: (offset: number) => any) => {
  let calls = 0;
  // read with a query of its own, which is not a page
  jest.spyOn(netsuite, 'hasRecordId').mockResolvedValue(true);
  return jest.spyOn(QorusRequest, 'post').mockImplementation((async ({ params }: any) => {
    if (++calls > 500) {
      throw new Error('the search does not end');
    }
    const [offset, limit] = [Number(params.offset), Number(params.limit)];
    if (!(limit >= 1 && limit <= 1000) || offset % limit || offset >= 100_000) {
      throw new Error(`the service refuses the page of ${limit} from ${offset}`);
    }
    const listed = Math.min(total, 100_000);
    const items = numbers(offset, limit, listed).map((id) => ({ id: String(id) }));
    return {
      data: answer?.(offset) ?? { items, count: items.length, hasMore: offset + limit < listed },
    };
  }) as any);
};

/** Supabase's table: each request gives as many rows as the server's own maximum allows */
const serveSupabase = (
  total: number,
  max = 1000,
  counted: number | null = total,
  refusedFrom = Infinity
) => {
  const range = jest.fn(async (from: number, to: number) => {
    if (range.mock.calls.length > 500) {
      throw new Error('the search does not end');
    }
    if (from >= refusedFrom) {
      return { data: null, error: { message: 'permission denied for table own' }, count: null };
    }
    return {
      data: numbers(from, Math.min(to - from + 1, max), total).map((id) => ({ id })),
      error: null,
      count: counted,
    };
  });
  const query: any = { range, order: () => query };
  jest
    .spyOn(supabase, 'createSupabaseClient')
    .mockReturnValue({ from: () => ({ select: () => query }) } as any);
  const own = { properties: { id: { type: 'integer', format: 'bigint', description: '<pk/>' } } };
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify({ definitions: { own } })));
  return range as any;
};

/** An app that reads pages for ever must fail the test, not fill the memory */
const limitCalls = (page: (position: string | undefined, size: number) => any) => {
  let calls = 0;
  return (position: string | undefined, size: number) => {
    if (++calls > 50) {
      throw new Error('the search does not end');
    }
    return page(position, size);
  };
};

/** Airtable's records: the answer for an offset and a page size; the tables are read without the mock's counter */
const serveAirtable = (page: (offset: string | undefined, size: number) => any) => {
  const requests = jest.fn(limitCalls(page));
  jest.spyOn(QorusRequest, 'get').mockImplementation((async (request: any) => {
    if (request.path === '/v0/meta/bases') {
      return { data: { bases: [{ id: 'app1', name: 'Base' }] } };
    }
    if (request.path.startsWith('/v0/meta/')) {
      return { data: { tables: [{ id: 'tbl1', name: 'Table' }] } };
    }
    return { data: requests(request.params.offset, Number(request.params.pageSize)) };
  }) as any);
  return requests as any;
};

const airtablePage = (total: number) => (offset: string | undefined, size: number) => {
  const from = Number(offset ?? 0);
  return {
    records: numbers(from, size, total).map((id) => ({
      id: String(id),
      createdTime: 't',
      fields: {},
    })),
    ...(from + size < total && { offset: String(from + size) }),
  };
};

/** Shopify's products: the answer for a cursor and a page size */
const serveShopify = (answer: (cursor: string | undefined, size: number) => any) => {
  const page = limitCalls(answer);
  return jest.spyOn(shopify, 'executeShopifyGraphQL').mockImplementation(
    async (_context: any, query: string) =>
      ({
        data: page(/after: "([^"]*)"/.exec(query)?.[1], Number(/first: (\w+)/.exec(query)![1])),
      }) as any
  );
};

const shopifyPage = (total: number) => (cursor: string | undefined, size: number) => {
  if (!(size >= 1 && size <= 250)) {
    throw new Error(`the service takes pages of 1 to 250 products, not ${size}`);
  }
  const from = Number(cursor ?? 0);
  return {
    products: {
      edges: numbers(from, size, total).map((id) => ({
        node: { id: `gid://shopify/Product/${id}`, title: 'x' },
      })),
      pageInfo: { hasNextPage: from + size < total, endCursor: total ? String(from + size) : null },
    },
  };
};

/** Asana's search as its documentation describes it: at most 100 tasks, no offset, and equal tasks in any order */
const serveAsana = (all: Array<{ gid: string; time: number }>) => {
  jest
    .spyOn(asanaConstants, 'getAsanaProjectByPath')
    .mockResolvedValue({ projectGid: 'p', workspaceGid: 'w' });
  jest.spyOn(asanaConstants, 'getAsanaCustomFields').mockResolvedValue(new Map());
  let calls = 0;
  return jest.spyOn(asanaClient, 'get').mockImplementation(async (_path: string, options: any) => {
    const { params } = options;
    const up = params.sort_ascending === 'true';
    const turn = calls++ % 2 ? -1 : 1;
    const after = Date.parse(params['created_at.after'] ?? '1900-01-01');
    const before = Date.parse(params['created_at.before'] ?? '2100-01-01');
    const tasks = all
      .filter((t) => t.time > after && t.time < before)
      .sort(
        (a, b) => (up ? a.time - b.time : b.time - a.time) || turn * (Number(a.gid) - Number(b.gid))
      );
    return {
      data: tasks
        .slice(0, Number(params.limit))
        .map((t) => ({ gid: t.gid, created_at: new Date(t.time).toISOString() })),
    } as any;
  });
};
// the tickets are read from two lists, which have the same ones here
apps['Freshdesk tickets'] = { ...apps.Freshdesk, options: { table: 'Tickets' }, lists: 2 };

afterEach(() => jest.restoreAllMocks());

describe.each(Object.keys(apps))('%s record search', (name) => {
  const { search, options, page, lists, serve } = apps[name];
  const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

  it.each([0, 1, page - 1, page, page + 1, 2 * page + 50])(
    'gives all of %i records',
    async (total) => {
      serve(total);
      expect(sorted(await read(search, options))).toEqual(numbers(0, total, total));
    }
  );

  it.each([7, page, 1000])('gives all records with a block size of %i', async (blockSize) => {
    serve(250);
    expect(sorted(await read(search, options, blockSize))).toEqual(numbers(0, 250, 250));
  });

  it.each([1, page, page + 50, 2 * page])('gives as many as a limit of %i', async (limit) => {
    serve(3 * page);
    const ids = await read(search, { ...options, limit });
    expect(ids).toHaveLength(limit);
    expect(new Set(ids).size).toBe(limit);
  });

  it('gives nothing for a limit of 0', async () => {
    const requests = serve(3 * page);
    expect(await read(search, { ...options, limit: 0 })).toEqual([]);
    expect(requests).not.toHaveBeenCalled();
  });

  it('makes no request after the last page', async () => {
    const requests = serve(page + 1);
    await read(search, options);
    expect(requests).toHaveBeenCalledTimes(2 * lists);
  });
});

describe('NetSuite pages', () => {
  const table = { table: 'customer' };

  it('names the greatest number of records of a query instead of a silent cut', async () => {
    serveNetsuite(100_050);
    const message = /incomplete: NetSuite gives only 100000 records/;
    await expect(read(searchNetsuiteRecords, table, 2000)).rejects.toThrow(message);
    await expect(read(searchNetsuiteRecords, { ...table, limit: 100_001 }, 2000)).rejects.toThrow(
      message
    );
    expect(await read(searchNetsuiteRecords, { ...table, limit: 100_000 }, 2000)).toHaveLength(
      100_000
    );
  });

  it('refuses an answer that says that more follow, and gives none', async () => {
    serveNetsuite(3000, (offset) => (offset ? { items: [], hasMore: true } : undefined));
    await expect(read(searchNetsuiteRecords, table)).rejects.toThrow(/follow, but gives none/);
  });

  it('asks for no more records than a limit below a page', async () => {
    const requests = serveNetsuite(3000);
    expect(await read(searchNetsuiteRecords, { ...table, limit: 30 })).toHaveLength(30);
    expect(requests.mock.calls.map(([{ params }]: any) => Number(params.limit))).toEqual([30]);
  });
});

describe('Supabase pages', () => {
  const table = { table: 'own' };

  it.each([
    [1000, 2500],
    [100, 1000],
    [7, 100],
  ])('gives all rows of a server with at most %i, in blocks of %i', async (max, blockSize) => {
    serveSupabase(620, max);
    expect(await read(searchSupabaseRecords, table, blockSize)).toEqual(numbers(0, 620, 620));
    serveSupabase(2600, 1000);
    expect(await read(searchSupabaseRecords, table, blockSize)).toHaveLength(2600);
  });

  it('refuses fewer rows than the server counted', async () => {
    serveSupabase(100, 1000, 150);
    await expect(read(searchSupabaseRecords, table)).rejects.toThrow(
      /counts 150 rows, but gives only 100/
    );
  });

  it('reads until there are no more if the server counts none', async () => {
    serveSupabase(250, 100, null);
    expect(await read(searchSupabaseRecords, table)).toEqual(numbers(0, 250, 250));
  });

  it.each([0, 1000])('gives the error of the service from row %i on', async (refusedFrom) => {
    serveSupabase(2600, 1000, 2600, refusedFrom);
    await expect(read(searchSupabaseRecords, table)).rejects.toThrow(
      'Supabase error: permission denied for table own'
    );
  });

  it('asks for pages of 1000 rows, and for no more than the limit', async () => {
    const requests = serveSupabase(2600, 5000);
    expect(await read(searchSupabaseRecords, { ...table, limit: 1200 }, 2000)).toHaveLength(1200);
    expect(requests.mock.calls).toEqual([
      [0, 999],
      [1000, 1199],
    ]);
  });
});

describe('Airtable pages', () => {
  const table = { table: 'Base/Table' };

  it('reads on after a page with fewer records than asked for, or with none', async () => {
    const pages: Record<string, any> = {
      first: { records: [{ id: '1', fields: {} }], offset: 'second' },
      second: { records: [], offset: 'third' },
      third: { records: [{ id: '2', fields: {} }] },
    };
    serveAirtable((offset) => pages[offset ?? 'first']);
    expect(await read(searchAirtableRecords, table)).toEqual([1, 2]);
  });

  it.each([
    ['without a list of records', () => ({}), /no list of records/],
    ['that names its own page as the next', () => ({ records: [], offset: 'x' }), /same page/],
  ])('refuses an answer %s', async (_name, answer, message) => {
    serveAirtable(answer);
    await expect(read(searchAirtableRecords, table)).rejects.toThrow(message);
  });
});

describe('Shopify pages', () => {
  const table = { table: 'Products' };
  it.each([
    ['without products', () => ({}), /no products/],
    [
      'without the place of the next page',
      () => ({ products: { edges: [], pageInfo: { hasNextPage: true } } }),
      /not where/,
    ],
    [
      'that names its own page as the next',
      () => ({ products: { edges: [], pageInfo: { hasNextPage: true, endCursor: 'x' } } }),
      /not where/,
    ],
  ])('refuses an answer %s', async (_name, answer, message) => {
    serveShopify(answer);
    await expect(read(searchShopifyRecords, table)).rejects.toThrow(message);
  });
});

it('asks Freshdesk for pages of one size', async () => {
  const requests = apps.Freshdesk.serve(300);
  await read(searchFreshdeskRecords, { table: 'Contacts', limit: 150 });
  expect(requests.mock.calls.map(([, options]: any) => options.params)).toEqual([
    { per_page: '100', page: '1' },
    { per_page: '100', page: '2' },
  ]);
});

it('reads on until enough records match a condition that the app checks itself', async () => {
  jest.spyOn(freshdeskClient, 'get').mockImplementation(async (_path: string, options: any) => {
    const size = Number(options.params.per_page);
    return numbers((Number(options.params.page) - 1) * size, size, 250).map((id) => ({
      id,
      subject: id % 60 ? 'other' : 'wanted',
    })) as any;
  });
  const where = {
    exp: 'contains',
    args: [
      { type_code: 'field reference', field: 'subject' },
      { type_code: 'value', value: 'wanted' },
    ],
  };
  const options = { table: 'Tickets' };
  expect(await read(searchFreshdeskRecords, options, 1000, where)).toEqual([60, 120, 180, 240]);
  expect(await read(searchFreshdeskRecords, { ...options, limit: 3 }, 1000, where)).toEqual([
    60, 120, 180,
  ]);
});

it.each([undefined, {}, { results: null }])(
  'refuses the answer %j without a list',
  async (answer) => {
    jest.spyOn(freshdeskClient, 'get').mockResolvedValue(answer as any);
    await expect(read(searchFreshdeskRecords, { table: 'Tickets' })).rejects.toThrow(
      'The answer has no list of records'
    );
  }
);

it('gives no block after one that was given up while it was read', async () => {
  let answer = (_items: any) => {};
  jest
    .spyOn(freshdeskClient, 'get')
    .mockImplementation(() => new Promise((resolve) => (answer = resolve)) as any);
  const next: any = await searchFreshdeskRecords(context, undefined as any, { table: 'Contacts' });
  const first = next(context, 10);
  await expect(next(context, 10)).rejects.toThrow('start the search again');
  answer([{ id: 1 }]);
  await first;
  await expect(next(context, 10)).rejects.toThrow('start the search again');
});

describe('Freshdesk tickets', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const date = (days: number) => new Date(now - days * DAY).toISOString().replace(/\.\d+/, '');

  /**
   * Serves tickets created the given numbers of days ago; their IDs count from 1.  As the reference says, the list has
   * only those of the past 30 days without "updated_since", and sorts by the creation, the last one first.  With
   * "leavesUnchanged", "updated_since" gives only the tickets with an even ID, as if no other was ever changed.
   */
  const serve = (days: number[], leavesUnchanged = false) => {
    const tickets = days.map((age, i) => ({
      id: i + 1,
      created_at: date(age),
      status: (i % 4) + 2,
    }));
    const lists: Record<string, any[]> = {};
    return jest
      .spyOn(freshdeskClient, 'get')
      .mockImplementation(async (path: string, options: any) => {
        expect(path).toBe('/api/v2/tickets');
        const { updated_since, order_by, order_type, page, per_page } = options.params;
        if (updated_since !== undefined) {
          expect(updated_since).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        }
        const sign = (order_type ?? 'desc') === 'desc' ? -1 : 1;
        const field = order_by ?? 'created_at';
        const list = (lists[JSON.stringify([updated_since, sign, field])] ??= tickets
          .filter((ticket, i) =>
            updated_since === undefined
              ? days[i] < 30
              : ticket.created_at >= updated_since && !(leavesUnchanged && ticket.id % 2)
          )
          .sort((a: any, b: any) =>
            a[field] < b[field] ? -sign : a[field] > b[field] ? sign : 0
          ));
        return list.slice((page - 1) * per_page, page * per_page) as any;
      });
  };
  const options = { table: 'Tickets' };
  const ages = Array.from({ length: 450 }, (_, i) => i / 5);

  it.each([7, 100, 1000])('gives the tickets of any age once, in blocks of %i', async (size) => {
    serve(ages);
    expect(await read(searchFreshdeskRecords, options, size)).toEqual(numbers(0, 450, 450));
  });

  it.each([150, 250, undefined])(
    'gives each of 250 tickets once with the limit %p',
    async (limit) => {
      serve(ages.slice(0, 250));
      expect(await read(searchFreshdeskRecords, { ...options, limit })).toEqual(
        numbers(0, limit ?? 250, 250)
      );
    }
  );

  it('gives a ticket of 20 years ago', async () => {
    serve([1, 20 * 365]);
    expect(await read(searchFreshdeskRecords, options)).toEqual([1, 2]);
  });

  it('gives the recent tickets also if the service leaves out those that were never changed', async () => {
    serve(ages, true);
    // 150 tickets of the past 30 days, and the changed ones of the others
    const expected = numbers(0, 450, 450).filter((id) => id <= 150 || id % 2 === 0);
    expect(await read(searchFreshdeskRecords, options)).toEqual(expected);
    expect(await read(searchFreshdeskRecords, { ...options, limit: 5 }, 1000)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it('keeps the order that is asked for', async () => {
    serve(ages, true);
    const oldest = await read(searchFreshdeskRecords, {
      ...options,
      orderBy: { field: 'created_at', direction: 'asc' },
    });
    expect(oldest).toEqual(
      numbers(0, 450, 450)
        .filter((id) => id <= 150 || id % 2 === 0)
        .reverse()
    );
    const states = await read(searchFreshdeskRecords, {
      ...options,
      orderBy: { field: 'status', direction: 'desc' },
    });
    const status = states.map((id) => ((id - 1) % 4) + 2);
    expect(status).toEqual([...status].sort((a, b) => b - a));
    expect(new Set(states).size).toBe(300);
    expect(states).toHaveLength(300);
  });

  it('asks both lists on every page with the same parameters', async () => {
    const requests = serve(ages.map((age) => age / 5));
    await read(searchFreshdeskRecords, { ...options, limit: 150 });
    expect(requests.mock.calls.map(([, { params }]: any) => params)).toEqual([
      { per_page: '100', page: '1', updated_since: '2000-01-01T00:00:00Z' },
      { per_page: '100', page: '1' },
      { per_page: '100', page: '2', updated_since: '2000-01-01T00:00:00Z' },
      { per_page: '100', page: '2' },
    ]);
  });

  it('reads a refused page again', async () => {
    const requests = serve(ages);
    const next: any = await searchFreshdeskRecords(context, undefined as any, options as any);
    expect((await next(context, 100)).id).toHaveLength(100);
    requests.mockRejectedValueOnce(new Error('not now'));
    await expect(next(context, 100)).rejects.toThrow('not now');
    expect((await next(context, 1000)).id.map(Number)).toEqual(numbers(100, 350, 450));
  });

  it.each([
    [29950, undefined],
    [30000, 30000],
    [30001, 30000],
  ])('gives what it can of %i tickets with the limit %p', async (total, limit) => {
    serve(Array.from({ length: total }, (_, i) => 100 + i / 1000));
    expect(await read(searchFreshdeskRecords, { ...options, limit })).toHaveLength(limit ?? total);
  });

  it('names the greatest number of tickets that the service lists instead of a silent cut', async () => {
    const requests = serve(Array.from({ length: 30001 }, (_, i) => 100 + i / 1000));
    await expect(read(searchFreshdeskRecords, options)).rejects.toThrow(
      /at most 30000 tickets of a list, and more can follow: add a condition/
    );
    expect(Math.max(...requests.mock.calls.map(([, { params }]: any) => Number(params.page)))).toBe(
      300
    );
  });

  it('reads more than 300 pages of another table', async () => {
    apps.Freshdesk.serve(30001);
    expect(await read(searchFreshdeskRecords, { table: 'Contacts' })).toHaveLength(30001);
  });
});

describe('Freshdesk query', () => {
  const where: any = {
    exp: '==',
    args: [
      { type_code: 'field reference', field: 'status' },
      { type_code: 'value', value: 2 },
    ],
  };
  const serve = (total: number) =>
    jest.spyOn(freshdeskClient, 'get').mockImplementation(
      async (_path: string, options: any) =>
        ({
          total,
          results: numbers((Number(options.params.page) - 1) * 30, 30, total).map((id) => ({
            id,
            status: 2,
          })),
        }) as any
    );

  it.each([31, 300])('gives all of %i records', async (total) => {
    serve(total);
    expect(await read(searchFreshdeskRecords, { table: 'Tickets' }, 1000, where)).toHaveLength(
      total
    );
  });

  it('names the limit of the service instead of a silent cut', async () => {
    serve(301);
    await expect(read(searchFreshdeskRecords, { table: 'Tickets' }, 1000, where)).rejects.toThrow(
      /at most 300 records/
    );
  });

  it('gives what a limit asks for', async () => {
    serve(500);
    expect(
      await read(searchFreshdeskRecords, { table: 'Tickets', limit: 300 }, 1000, where)
    ).toHaveLength(300);
  });
});

describe('Asana order', () => {
  const table = { table: 'Workspace|Project' };
  const tasks = (count: number, time: (n: number) => number) =>
    numbers(0, count, count).map((n) => ({ gid: String(n), time: time(n) }));

  it.each(['asc', 'desc'])(
    'keeps tasks with the same creation time at the border of a page (%s)',
    async (direction) => {
      // 60 tasks for each time: every page ends in the middle of such a group
      serveAsana(tasks(330, (n) => Math.ceil(n / 60) * 1000));
      const ids = await read(searchAsanaRecords, {
        ...table,
        orderBy: { field: 'created_at', direction },
      });
      expect(ids).toHaveLength(330);
      expect(new Set(ids).size).toBe(330);
    }
  );

  it.each([100, 150])('fails for %i and more tasks with the same creation time', async (same) => {
    serveAsana(tasks(same + 20, (n) => (n <= same ? 5000 : 5000 + n)));
    await expect(
      read(searchAsanaRecords, { ...table, orderBy: { field: 'created_at', direction: 'asc' } })
    ).rejects.toThrow(/same creation time/);
  });

  it('gives up to 100 tasks in another order, and an error for more', async () => {
    const other = { ...table, orderBy: { field: 'modified_at' } };
    serveAsana(tasks(100, (n) => n * 1000));
    expect(await read(searchAsanaRecords, other)).toHaveLength(100);
    serveAsana(tasks(101, (n) => n * 1000));
    await expect(read(searchAsanaRecords, other)).rejects.toThrow(
      /sorted by "modified_at", and more match/
    );
    expect(await read(searchAsanaRecords, { ...other, limit: 100 })).toHaveLength(100);
  });
});
