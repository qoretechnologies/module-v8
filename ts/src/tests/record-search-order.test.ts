// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The order of the rows between the pages of a search.  The services here do what a database does: rows between which
 * the order of a request does not decide come in another order for each request.
 */

import http from 'node:http';
import { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { clearFieldCache } from '../apps/netsuite/helpers/record-based/constants';
import { searchNetsuiteRecords } from '../apps/netsuite/helpers/record-based/search-records';
import { searchSupabaseRecords } from '../apps/supabase/helpers/record-based/search-records';

const context: any = {
  conn_opts: { token: 'invented', projectId: 'p1', account_id: 'invented' },
};
const KEY = 'Note:\nThis is a Primary Key.<pk/>';

type TRow = Record<string, any>;
type TTerm = { column: string; descending: boolean };

const rows = (count: number, make: (n: number) => TRow): TRow[] =>
  Array.from({ length: count }, (_, n) => make(n));

/** Gives a page of the rows; the rows between which the order does not decide start at another one each time */
const pages = (all: TRow[]) => {
  let requests = 0;
  return (order: TTerm[], offset: number, limit: number): TRow[] => {
    const start = (++requests * 377) % all.length;
    const compare = (a: TRow, b: TRow) => {
      for (const { column, descending } of order) {
        if (a[column] !== b[column]) {
          return (a[column] < b[column] ? -1 : 1) * (descending ? -1 : 1);
        }
      }
      return 0;
    };
    return [...all.slice(start), ...all.slice(0, start)]
      .sort(compare)
      .slice(offset, offset + limit);
  };
};

/** Reads the blocks that a search still has, and returns their rows */
const readBlocks = async (next: any, blockSize: number): Promise<TRow[]> => {
  const found: TRow[] = [];
  for (let calls = 0; calls < 20; calls++) {
    const block = await next(context, blockSize);
    const names = Object.keys(block ?? {});
    const size = names.length ? block[names[0]].length : 0;
    for (let i = 0; i < size; i++) {
      found.push(Object.fromEntries(names.map((name) => [name, block[name][i]])));
    }
    if (size < blockSize) {
      return found;
    }
  }
  throw new Error('the search does not end');
};

/** Reads a whole search, and returns its rows */
const read = async (search: any, options: any, blockSize = 1000, where?: any): Promise<TRow[]> =>
  readBlocks(await search(context, where, options), blockSize);

/** Failures of a request that can pass by themselves: the text for the caller, and the answer */
const PASSING: Array<[string, () => Response]> = [
  ...[408, 425, 429, 500, 503].map((status): [string, () => Response] => [
    `HTTP status ${status}`,
    () => new Response('{"message":"later"}', { status }),
  ]),
  [
    'fetch failed',
    () => {
      throw new TypeError('fetch failed');
    },
  ],
];

const texts = (found: TRow[]) => found.map((row) => JSON.stringify(row)).sort();

afterEach(() => {
  jest.restoreAllMocks();
  clearFieldCache();
});

describe('Supabase: the order between pages', () => {
  /**
   * Serves a table: the request for its description, and the ones for its rows; returns the orders that were sent
   *
   * @param properties the columns, or what the service answers instead of a description
   */
  const serve = (
    all: TRow[],
    properties: Record<string, any> | (() => Response),
    maximum = 1000
  ) => {
    const page = pages(all);
    const orders: Array<string | null> = [];
    const addresses: URL[] = [];
    const described = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const address = new URL(String(url));
      if (address.pathname === '/rest/v1/') {
        described();
        return typeof properties === 'function'
          ? properties()
          : new Response(JSON.stringify({ definitions: { own: { properties } } }));
      }
      addresses.push(address);
      const params = address.searchParams;
      const order = params.get('order');
      orders.push(order);
      // a name in double quotes, or letters, digits and "_"
      const terms = order?.match(/(?:"(?:[^"\\]|\\.)*"|\w+)\.(?:asc|desc)(?=,|$)/g) ?? [];
      expect(terms.join(',')).toBe(order ?? '');
      const parsed = terms.map((term) => ({
        column: term
          .replace(/\.(?:asc|desc)$/, '')
          .replace(/^"|"$/g, '')
          .replace(/\\(.)/g, '$1'),
        descending: term.endsWith('.desc'),
      }));
      for (const { column } of parsed) {
        if (typeof properties === 'object' && properties[column]?.format === 'json') {
          const message = 'could not identify an ordering operator for type json';
          return new Response(JSON.stringify({ message, code: '42883' }), { status: 404 });
        }
      }
      const offset = Number(params.get('offset'));
      const data = page(parsed, offset, Math.min(Number(params.get('limit')), maximum));
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Range': `${offset}-${offset + data.length - 1}/${all.length}` },
      });
    });
    return { orders, addresses, described };
  };

  const id = { type: 'integer', format: 'bigint', description: KEY };
  const name = { type: 'string', format: 'text' };
  const document = { format: 'json' };
  const table = { table: 'own' };

  it('gives every row once with the primary key', async () => {
    const all = rows(2600, (n) => ({ id: n, name: `n${n % 3}` }));
    const { orders } = serve(all, { name, id });
    expect(texts(await read(searchSupabaseRecords, table))).toEqual(texts(all));
    expect(orders).toEqual(Array(3).fill('id.asc,name.asc'));
  });

  it.each([true, false])(
    'keeps the order that is asked for, also with equal values (ascending: %s)',
    async (ascending) => {
      const all = rows(2600, (n) => ({ id: n, name: `n${n % 3}` }));
      const { orders } = serve(all, { id, name });
      const found = await read(searchSupabaseRecords, {
        ...table,
        orderBy: { column: 'name', ascending },
      });
      expect(texts(found)).toEqual(texts(all));
      const names = found.map((row) => row.name);
      expect(names).toEqual(ascending ? [...names].sort() : [...names].sort().reverse());
      expect(new Set(orders)).toEqual(new Set([`name.${ascending ? 'asc' : 'desc'},id.asc`]));
    }
  );

  it('does not add the column that is asked for', async () => {
    const all = rows(1200, (n) => ({ id: n, name: 'x' }));
    const { orders } = serve(all, { id, name });
    const orderBy = { column: 'id', ascending: false };
    const found = await read(searchSupabaseRecords, { ...table, orderBy });
    expect(found.map((row) => row.id)).toEqual(all.map((row) => row.id).reverse());
    expect(new Set(orders)).toEqual(new Set(['id.desc,name.asc']));
  });

  it('gives every row once with a key of two columns', async () => {
    const all = rows(2600, (n) => ({ a: n % 40, name: 'x', b: Math.floor(n / 40) }));
    const { orders } = serve(all, { a: id, name, b: id });
    expect(texts(await read(searchSupabaseRecords, table))).toEqual(texts(all));
    expect(orders[0]).toBe('a.asc,b.asc,name.asc');
  });

  it('gives every row once without a key, with columns that cannot be sorted', async () => {
    const all = rows(2600, (n) => ({
      name: `n${n % 50}`,
      document: { n },
      state: n % 2 ? 'on' : 'off',
      size: Math.floor(n / 50),
      place: '(1,2)',
    }));
    const { orders } = serve(all, {
      name,
      document,
      state: { type: 'string', format: 'public.state', enum: ['on', 'off'] },
      size: { type: 'integer', format: 'integer' },
      place: { type: 'string', format: 'point' },
    });
    expect(texts(await read(searchSupabaseRecords, table))).toEqual(texts(all));
    expect(orders[0]).toBe('name.asc,state.asc,size.asc');
  });

  it('gives every row once of a view that repeats the marked column', async () => {
    const all = rows(2600, (n) => ({ id: Math.floor(n / 4), name: `n${n % 4}` }));
    serve(all, { id, name });
    expect(texts(await read(searchSupabaseRecords, table))).toEqual(texts(all));
  });

  it.each([
    ['a.b, "c"\\', '"a.b, \\"c\\"\\\\".asc'],
    ['first name', '"first name".asc'],
    ['größe', '"größe".asc'],
  ])('gives the name of a column in double quotes if it has to be: %s', async (column, order) => {
    const all = rows(1200, (n) => ({ [column]: n }));
    const { orders } = serve(all, { [column]: { format: 'bigint' } });
    expect(texts(await read(searchSupabaseRecords, table))).toEqual(texts(all));
    expect(orders[0]).toBe(order);
  });

  it('keeps the address short for a table with very many columns', async () => {
    const all = rows(1200, (n) => ({ id: n }));
    const many = Object.fromEntries(
      rows(900, (n) => ({ n })).map(({ n }) => [`column_${n}`, name])
    );
    const { orders } = serve(all, { ...many, id });
    expect(texts(await read(searchSupabaseRecords, table))).toEqual(texts(all));
    expect(encodeURIComponent(orders[0]!).length).toBeLessThanOrEqual(4000);
    expect(orders[0]).toMatch(/^id\.asc,column_0\.asc,.*\.asc$/);
  });

  it('sends a condition of the search together with the order', async () => {
    const all = rows(1200, (n) => ({ id: n, name: 'x' }));
    const { addresses } = serve(all, { id, name });
    const where: any = { exp: '==', args: [{ field: 'name' }, { value: 'x' }] };
    expect(texts(await read(searchSupabaseRecords, table, 1000, where))).toEqual(texts(all));
    expect(addresses.map(({ searchParams }) => searchParams.get('name'))).toEqual(['eq.x', 'eq.x']);
    expect(addresses.map(({ searchParams }) => searchParams.get('order'))).toEqual(
      Array(2).fill('id.asc,name.asc')
    );
  });

  it('keeps the key and leaves out other columns if the condition makes the address long', async () => {
    const all = rows(1200, (n) => ({ id: n, name: 'x' }));
    const many = Object.fromEntries(
      rows(300, (n) => ({ n })).map(({ n }) => [`column_${n}`, name])
    );
    const { addresses } = serve(all, { ...many, name, id });
    const search = async (length: number) => {
      const where: any = { exp: '!=', args: [{ field: 'name' }, { value: 'y'.repeat(length) }] };
      addresses.length = 0;
      expect(texts(await read(searchSupabaseRecords, table, 1000, where))).toEqual(texts(all));
      return addresses[0];
    };
    const address = await search(6000);
    expect(address.searchParams.get('order')).toMatch(/^id\.asc,column_0\.asc,/);
    expect(address.href.length).toBeLessThan(7600);
    expect((await search(9000)).searchParams.get('order')).toBe('id.asc');
  });

  it.each([
    ['refused', () => new Response('{"message":"no"}', { status: 403 })],
    ['not found', () => new Response('', { status: 404 })],
    ['no JSON', () => new Response('<html>')],
    ['without the table', () => new Response('{"definitions":{}}')],
  ])('goes on without an order if the description is %s', async (_name, answer) => {
    const all = rows(1200, (n) => ({ id: n }));
    const { orders } = serve(all, answer);
    expect(await read(searchSupabaseRecords, table)).toHaveLength(1200);
    const orderBy = { column: 'id' };
    expect(texts(await read(searchSupabaseRecords, { ...table, orderBy }))).toEqual(texts(all));
    expect(orders).toEqual([null, null, 'id.asc', 'id.asc']);
  });

  it.each(PASSING)(
    'ends the block if the request for the description fails with %s, and reads it all when it is repeated',
    async (reason, answer) => {
      const all = rows(1200, (n) => ({ id: n }));
      let failures = 1;
      const { orders, described } = serve(all, () => {
        if (failures--) {
          return answer();
        }
        return new Response(JSON.stringify({ definitions: { own: { properties: { id } } } }));
      });
      const next: any = await searchSupabaseRecords(context, undefined, table as any);
      await expect(next(context, 1000)).rejects.toThrow(
        `The description of the table "own" could not be read (${reason})`
      );
      expect(orders).toEqual([]);
      expect(await readBlocks(next, 1000)).toEqual(all);
      expect(orders).toEqual(['id.asc', 'id.asc']);
      expect(described).toHaveBeenCalledTimes(2);
    }
  );

  it('reads a limit within a page with one request, also in smaller blocks', async () => {
    const { orders } = serve(
      rows(1200, (n) => ({ id: n })),
      { id }
    );
    const found = await read(searchSupabaseRecords, { ...table, limit: 500 }, 100);
    expect(new Set(texts(found)).size).toBe(500);
    expect(orders).toEqual([null]);
  });

  it('starts again with the order if the server gives fewer rows than the limit', async () => {
    const all = rows(700, (n) => ({ id: n }));
    const { orders } = serve(all, { id }, 200);
    const found = await read(searchSupabaseRecords, { ...table, limit: 700 }, 300);
    expect(found).toEqual(all);
    expect(orders).toEqual([null, ...Array(4).fill('id.asc')]);
  });

  it('gives no row of the page that it read before the order if the description is refused', async () => {
    const all = rows(700, (n) => ({ id: n }));
    const { orders } = serve(all, () => new Response('', { status: 403 }), 200);
    const next: any = await searchSupabaseRecords(context, undefined, {
      ...table,
      limit: 700,
    } as any);
    const block = await next(context, 200);
    // the rows of the second request, which starts at the first row again
    expect(block.id[0]).toBe((2 * 377) % 700);
    expect(block.id).toHaveLength(200);
    expect(orders).toEqual([null, null]);
  });

  it('gives no row of the page that it read before the order if the description fails', async () => {
    const all = rows(700, (n) => ({ id: n }));
    let failures = 1;
    const { orders } = serve(
      all,
      () =>
        failures--
          ? new Response('', { status: 503 })
          : new Response(JSON.stringify({ definitions: { own: { properties: { id } } } })),
      200
    );
    const next: any = await searchSupabaseRecords(context, undefined, {
      ...table,
      limit: 700,
    } as any);
    await expect(next(context, 300)).rejects.toThrow('HTTP status 503');
    expect(await readBlocks(next, 300)).toEqual(all);
    expect(orders).toEqual([null, null, ...Array(4).fill('id.asc')]);
  });

  it.each([
    ['the first page with the order', undefined, 0, ['id.asc', 'id.asc']],
    ['the page after a new start', 700, 1, [null, 'id.asc', 'id.asc', 'id.asc', 'id.asc']],
  ])(
    'gives every row once if %s fails and the block is repeated',
    async (_name, limit, at, sent) => {
      const all = rows(limit ? 700 : 1200, (n) => ({ id: n }));
      const { orders } = serve(all, { id }, limit ? 200 : 1000);
      const answer = jest.mocked(globalThis.fetch).getMockImplementation()!;
      let pagesRead = 0;
      jest
        .mocked(globalThis.fetch)
        .mockImplementation(async (url: any, options: any) =>
          !String(url).endsWith('/rest/v1/') && pagesRead++ === at
            ? new Response('{"message":"too busy"}', { status: 400 })
            : answer(url, options)
        );
      const next: any = await searchSupabaseRecords(context, undefined, { ...table, limit } as any);
      await expect(next(context, 300)).rejects.toThrow('too busy');
      expect(await readBlocks(next, 300)).toEqual(all);
      expect(orders).toEqual(sent);
    }
  );

  it.each([1000, 1001])(
    'asks for the description only above one page (limit %i)',
    async (limit) => {
      const { orders, described } = serve(
        rows(1200, (n) => ({ id: n })),
        { id }
      );
      expect(await read(searchSupabaseRecords, { ...table, limit })).toHaveLength(limit);
      expect(described).toHaveBeenCalledTimes(limit > 1000 ? 1 : 0);
      expect(orders).toEqual(limit > 1000 ? ['id.asc', 'id.asc'] : [null]);
    }
  );
});

describe('NetSuite: the order between pages', () => {
  /**
   * Serves a record type; returns the queries of its pages
   *
   * @param columns the fields of the type
   * @param answer what the service answers instead of the first record
   */
  const serve = (
    all: TRow[],
    columns = Object.keys(all[0]),
    answer?: () => Response | undefined
  ) => {
    const page = pages(all);
    const queries: string[] = [];
    const described = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, options: any) => {
      described();
      const { origin, pathname, search } = new URL(String(url));
      expect(origin).toBe('https://invented.suitetalk.api.netsuite.com');
      expect(pathname + search).toBe('/services/rest/query/v1/suiteql?offset=0&limit=1');
      expect(JSON.parse(options.body)).toEqual({ q: 'SELECT * FROM customer' });
      const items = all.slice(0, 1);
      return answer?.() ?? new Response(JSON.stringify({ items, hasMore: all.length > 1 }));
    });
    jest.spyOn(QorusRequest, 'post').mockImplementation((async ({ params, data }: any) => {
      const [offset, limit] = [Number(params.offset), Number(params.limit)];
      queries.push(data.q);
      const order = (/ ORDER BY (.*)$/.exec(data.q)?.[1] ?? '').split(/, ?/).filter(Boolean);
      const terms = order.map((term) => {
        const [column, direction] = term.split(' ');
        if (!columns.includes(column)) {
          throw new Error(`Field '${column}' was not found`);
        }
        return { column, descending: direction === 'DESC' };
      });
      const items = page(terms, offset, limit);
      return { data: { items, count: items.length, hasMore: offset + limit < all.length } };
    }) as any);
    return { queries, described };
  };
  const table = { table: 'customer' };

  it('gives every record once', async () => {
    const all = rows(2600, (n) => ({ id: String(n), name: `n${n % 3}` }));
    const { queries } = serve(all);
    expect(texts(await read(searchNetsuiteRecords, table))).toEqual(texts(all));
    expect(queries).toEqual(Array(3).fill('SELECT * FROM customer ORDER BY id ASC'));
  });

  it.each(['asc', 'desc'])('keeps the order that is asked for (%s)', async (direction) => {
    const all = rows(2600, (n) => ({ id: String(n), name: `n${n % 3}` }));
    const { queries } = serve(all);
    const orderBy = { field: 'name', direction };
    const found = await read(searchNetsuiteRecords, { ...table, orderBy });
    expect(texts(found)).toEqual(texts(all));
    const names = found.map((row) => row.name);
    expect(names).toEqual(direction === 'asc' ? [...names].sort() : [...names].sort().reverse());
    expect(queries[0]).toBe(
      `SELECT * FROM customer ORDER BY name ${direction.toUpperCase()}, id ASC`
    );
  });

  it('does not add the ID if it is asked for', async () => {
    const all = rows(1200, (n) => ({ id: n }));
    const { queries, described } = serve(all);
    const orderBy = { field: 'id', direction: 'desc' };
    expect(await read(searchNetsuiteRecords, { ...table, orderBy })).toEqual([...all].reverse());
    expect(queries[0]).toBe('SELECT * FROM customer ORDER BY id DESC');
    expect(described).not.toHaveBeenCalled();
  });

  it('asks for no order that a record type without an ID does not have', async () => {
    const { queries } = serve(rows(1200, (n) => ({ code: n })));
    expect(await read(searchNetsuiteRecords, table)).toHaveLength(1200);
    expect(queries).toEqual(Array(2).fill('SELECT * FROM customer'));
  });

  it('asks for no order of a record type without a record, whose fields are not known', async () => {
    const { queries } = serve([], ['code']);
    expect(await read(searchNetsuiteRecords, table)).toEqual([]);
    expect(queries).toEqual(['SELECT * FROM customer']);
  });

  it.each([
    ['refused', () => new Response('{"title":"no","status":403}', { status: 403 })],
    ['no JSON', () => new Response('<html>')],
  ])('goes on without an order if the first record is %s', async (_name, answer) => {
    const { queries } = serve(
      rows(1200, (n) => ({ id: n })),
      ['id'],
      answer
    );
    expect(await read(searchNetsuiteRecords, table)).toHaveLength(1200);
    expect(queries).toEqual(Array(2).fill('SELECT * FROM customer'));
  });

  it.each(PASSING)(
    'ends the block if the request for the fields fails with %s, and reads it all when it is repeated',
    async (reason, answer) => {
      const all = rows(1200, (n) => ({ id: n }));
      let failures = 1;
      const { queries } = serve(all, ['id'], () => (failures-- ? answer() : undefined));
      const next: any = await searchNetsuiteRecords(context, undefined, table as any);
      await expect(next(context, 1000)).rejects.toThrow(
        `The list of the fields of the record type "customer" could not be read (${reason})`
      );
      expect(queries).toEqual([]);
      expect(await readBlocks(next, 1000)).toEqual(all);
      expect(queries).toEqual(Array(2).fill('SELECT * FROM customer ORDER BY id ASC'));
    }
  );

  it.each([1000, 1001])('asks for the fields only above one page (limit %i)', async (limit) => {
    const { queries, described } = serve(rows(1200, (n) => ({ id: n })));
    expect(await read(searchNetsuiteRecords, { ...table, limit })).toHaveLength(limit);
    expect(described).toHaveBeenCalledTimes(limit > 1000 ? 1 : 0);
    expect(queries[0]).toBe(`SELECT * FROM customer${limit > 1000 ? ' ORDER BY id ASC' : ''}`);
  });
});

describe('A login that a request cannot have', () => {
  const realFetch = globalThis.fetch;
  const searches: Array<[string, any, any]> = [
    ['Supabase', searchSupabaseRecords, { table: 'own' }],
    ['NetSuite', searchNetsuiteRecords, { table: 'customer' }],
  ];
  const sent: Array<string | undefined> = [];
  const server = http.createServer((request, response) => {
    sent.push(request.headers.authorization);
    request.resume();
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Content-Range', '*/0');
    response.end(request.method === 'POST' ? '{"items":[],"hasMore":false}' : '[]');
  });

  beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));
  afterAll(() => new Promise((resolve) => server.close(resolve)));
  beforeEach(() => {
    sent.length = 0;
    const { port } = server.address() as AddressInfo;
    // the real fetch() makes every request, but only to the server above
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const { pathname, search } = new URL(String(input));
      return realFetch(`http://127.0.0.1:${port}${pathname}${search}`, init);
    });
  });

  const readWith = async (search: any, token: string, options: any) => {
    const own: any = { conn_opts: { ...context.conn_opts, token } };
    return (await search(own, undefined, options))(own, 1000);
  };

  describe.each(searches)('%s', (_app, search, options) => {
    it.each([
      ['a line break', '\n'],
      ['a return and a line break', '\r\n'],
      ['a character with the code 0', '\0'],
      ['a control character', '\x01'],
      ['a character above 255', '\u2019'],
    ])('gives the reason in fixed words for %s, and sends nothing', async (_what, character) => {
      const token = `invented-first${character}invented-second`;
      const error = await readWith(search, token, options).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe(
        'The login of the connection holds a character that is not allowed in a request'
      );
      // the text, the stack, every cause and all other values of the error
      expect(inspect(error, { depth: 20, showHidden: true })).not.toMatch(
        /invented-(first|second)/
      );
      expect(sent).toEqual([]);
    });

    it('sends a login with a line break at its end without it', async () => {
      await readWith(search, 'invented\n', options);
      expect(sent.length).toBeGreaterThan(0);
      expect(new Set(sent)).toEqual(new Set(['Bearer invented']));
    });
  });
});
