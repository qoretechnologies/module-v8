// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import dns from 'node:dns';
import http, { Server } from 'node:http';
import https from 'node:https';
import { AddressInfo } from 'node:net';
import { searchActiveCampaignRecords } from '../apps/active-campaign/helpers/record-based/search-records';
import { searchAirtableRecords } from '../apps/airtable/helpers/record-based/search-records';
import { searchAsanaRecords } from '../apps/asana/helpers/record-based/search-records';
import { searchAttioRecords } from '../apps/attio/helpers/record-based/search-records';
import { searchBambooHRRecords } from '../apps/bamboohr/helpers/record-based/search-records';
import { searchClickUpRecords } from '../apps/clickup/helpers/record-based/search-records';
import { searchJiraRecords } from '../apps/jira/helpers/record-based/search-records';
import { searchMondayRecords } from '../apps/monday/helpers/record-based/search-records';
import { searchNocoDBRecords } from '../apps/nocodb/helpers/record-based/search-records';
import { searchPipedriveRecords } from '../apps/pipedrive/helpers/record-based/search-records';
import { searchQuickbooksRecords } from '../apps/quickbooks/helpers/record-based/search-records';
import { searchShopifyRecords } from '../apps/shopify/helpers/record-based/search-records';
import { searchTrelloRecords } from '../apps/trello/helpers/record-based/search-records';
import { searchZendeskRecords } from '../apps/zendesk/helpers/record-based/search-records';
import { searchZohoCrmRecords } from '../apps/zohocrm/helpers/record-based/search-records';

// The searches of the apps whose service gives its records in pages, with a server on the loopback interface in the
// place of the service: the app's own code makes every request, and no request goes to another address

/** What an app asks for: the path without the query, the parameters and the body */
type TRequest = { path: string; params: Record<string, string>; body: any };

/** The service of the running test: its number of records, and how it ends or fails */
type TService = {
  total: number;
  /** the service names a next page after the last record: it has no records */
  isLastPageEmpty?: boolean;
  /** the service refuses the page with this number, counted from 1 */
  refused?: number;
};

type TApp = {
  search: any;
  table: string;
  /** the greatest number of records of a page */
  page: number;
  /** the column that has the numbers of the records, if it is not "id" */
  id?: string;
  answer: (request: TRequest) => any;
};

let server: Server;
let port: number;
let service: TService;
let app: TApp;
let pages: number;

/** The records of a page: their numbers, whether the service says that more follow, and where the next page starts */
const take = (from: number, size: number) => {
  if (!(from >= 0 && size >= 1 && size <= app.page)) {
    throw new Error(`the service refuses ${size} records from ${from}`);
  }
  if (++pages > 100) {
    throw new Error('the search does not end');
  }
  if (pages === service.refused) {
    throw new Error('the service refuses this page');
  }
  const count = Math.max(0, Math.min(size, service.total - from));
  return {
    ids: Array.from({ length: count }, (_, i) => String(from + i + 1)),
    more: service.isLastPageEmpty ? from < service.total : from + count < service.total,
    next: from + count,
  };
};

const apps: Record<string, TApp> = {
  ActiveCampaign: {
    search: searchActiveCampaignRecords,
    table: 'Contacts',
    page: 100,
    // the records after an ID, or from an offset on
    answer: ({ params }) => ({
      contacts: take(Number(params.id_greater ?? params.offset ?? 0), Number(params.limit)).ids.map(
        (id) => ({ id })
      ),
      meta: service.isLastPageEmpty ? {} : { total: String(service.total) },
    }),
  },
  Airtable: {
    search: searchAirtableRecords,
    table: 'Base/Table',
    page: 100,
    answer: ({ path, params }) => {
      if (path === '/v0/meta/bases') {
        return { bases: [{ id: 'app1', name: 'Base' }] };
      }
      if (path.startsWith('/v0/meta/')) {
        return { tables: [{ id: 'tbl1', name: 'Table' }] };
      }
      const { ids, more, next } = take(Number(params.offset ?? 0), Number(params.pageSize));
      return {
        records: ids.map((id) => ({ id, createdTime: 't', fields: {} })),
        ...(more && { offset: String(next) }),
      };
    },
  },
  Asana: {
    search: searchAsanaRecords,
    table: 'W|P',
    page: 100,
    // task n is created in second n: the next tasks are the ones before a time, the newest first
    answer: ({ path, params }) => {
      if (path.endsWith('/workspaces')) {
        return { data: [{ gid: '1', name: 'W' }] };
      }
      if (path.endsWith('/projects')) {
        return { data: [{ gid: '2', name: 'P' }] };
      }
      if (!path.endsWith('/tasks/search')) {
        return { data: [] };
      }
      const before = Date.parse(params['created_at.before'] ?? '2100-01-01') / 1000;
      const last = Math.min(service.total, Math.ceil(before) - 1);
      const { ids } = take(service.total - last, Number(params.limit));
      return {
        data: ids.map((id) => {
          const n = service.total + 1 - Number(id);
          return { gid: String(n), created_at: new Date(n * 1000).toISOString() };
        }),
      };
    },
  },
  Attio: {
    search: searchAttioRecords,
    table: 'people',
    page: 100,
    answer: ({ path, body }) =>
      path.endsWith('/records/query')
        ? {
            data: take(body.offset, body.limit).ids.map((id) => ({
              id: { record_id: id },
              created_at: 't',
              values: {},
            })),
          }
        : { data: [] },
  },
  BambooHR: {
    search: searchBambooHRRecords,
    table: 'Employees',
    // one report has all employees
    page: 1_000_000,
    answer: ({ path }) =>
      path.includes('meta/fields')
        ? [{ id: 'id', name: 'id', type: 'int', alias: 'id' }]
        : { employees: take(0, app.page).ids.map((id) => ({ id })) },
  },
  ClickUp: {
    search: searchClickUpRecords,
    table: 'T|T|T',
    page: 100,
    answer: ({ path, params }) => {
      for (const [end, key] of [
        ['/team', 'teams'],
        ['/space', 'spaces'],
        ['/folder', 'folders'],
        ['/list', 'lists'],
      ]) {
        if (path.endsWith(end)) {
          return { [key]: [{ id: '1', name: 'T' }] };
        }
      }
      if (path.endsWith('/field')) {
        return { fields: [] };
      }
      const { ids, more } = take(Number(params.page) * 100, 100);
      return { tasks: ids.map((id) => ({ id, name: 't' })), last_page: !more };
    },
  },
  Jira: {
    search: searchJiraRecords,
    table: 'K',
    page: 100,
    // the service names the next page and knows no start position
    answer: ({ path, params }) => {
      if (path.endsWith('/field')) {
        return [];
      }
      const { ids, more, next } = take(
        Number(params.nextPageToken ?? 0),
        Number(params.maxResults)
      );
      return {
        issues: ids.map((id) => ({ id, key: `K-${id}`, fields: {} })),
        isLast: !more,
        ...(more && { nextPageToken: String(next) }),
      };
    },
  },
  Monday: {
    search: searchMondayRecords,
    table: 'T',
    page: 500,
    answer: ({ body: { query } }) => {
      if (!query.includes('items_page')) {
        return { data: { boards: [{ id: '1', name: 'T', type: 'board' }] } };
      }
      const { ids, more, next } = take(
        Number(/cursor: "(\d+)"/.exec(query)?.[1] ?? 0),
        Number(/limit: (\d+)/.exec(query)![1])
      );
      const items = ids.map((id) => ({ id, name: 'i', column_values: [] }));
      return { data: { boards: [{ items_page: { cursor: more ? String(next) : null, items } }] } };
    },
  },
  NocoDB: {
    search: searchNocoDBRecords,
    table: 'T|T|T',
    page: 100,
    answer: ({ path, params }) => {
      if (path.includes('/meta/')) {
        return { list: [{ id: '1', title: 'T' }] };
      }
      const page = Number(params.page ?? 1);
      const size = Number(params.pageSize ?? params.limit);
      const { ids, more } = take((page - 1) * size, size);
      return {
        records: ids.map((id) => ({ id, fields: {} })),
        next: more ? `https://service.example.com/records?page=${page + 1}` : null,
      };
    },
  },
  Pipedrive: {
    search: searchPipedriveRecords,
    table: 'deals',
    page: 500,
    answer: ({ params }) => {
      const { ids, more, next } = take(Number(params.cursor ?? 0), Number(params.limit));
      return {
        data: ids.map((id) => ({ id })),
        additional_data: { next_cursor: more ? String(next) : null },
      };
    },
  },
  QuickBooks: {
    search: searchQuickbooksRecords,
    table: 'Customer',
    page: 1000,
    id: 'Id',
    answer: ({ params }) => {
      const [, start, size] = /(?: startposition (\d+))? maxresults (\d+)$/.exec(params.query)!;
      const { ids } = take(Number(start ?? 1) - 1, Number(size));
      return { QueryResponse: ids.length ? { Customer: ids.map((id) => ({ Id: id })) } : {} };
    },
  },
  Shopify: {
    search: searchShopifyRecords,
    table: 'Products',
    page: 250,
    answer: ({ body: { query } }) => {
      const { ids, more, next } = take(
        Number(/after: "([^"]*)"/.exec(query)?.[1] ?? 0),
        Number(/first: (\w+)/.exec(query)![1])
      );
      return {
        data: {
          products: {
            edges: ids.map((id) => ({ node: { id, title: 'x' } })),
            pageInfo: { hasNextPage: more, endCursor: ids.length ? String(next) : null },
          },
        },
      };
    },
  },
  Trello: {
    search: searchTrelloRecords,
    table: 'T|T',
    // one answer has at most this number of cards, and there is no request for the others
    page: 1000,
    answer: ({ path }) => {
      if (path.endsWith('/customFields')) {
        return [];
      }
      return path.endsWith('/cards')
        ? take(0, 1000).ids.map((id) => ({ id, name: 'c' }))
        : [{ id: '1', name: 'T' }];
    },
  },
  Zendesk: {
    search: searchZendeskRecords,
    table: 'tickets',
    page: 100,
    answer: ({ path, params }) => {
      if (path.includes('fields')) {
        return { ticket_fields: [], next_page: null };
      }
      const size = Number(params.per_page);
      const { ids, more } = take((Number(params.page) - 1) * size, size);
      return { tickets: ids.map((id) => ({ id })), next_page: more ? 'next' : null };
    },
  },
  'Zoho CRM': {
    search: searchZohoCrmRecords,
    table: 'Leads',
    page: 200,
    answer: ({ path, body }) => {
      if (path.endsWith('/fields')) {
        return { fields: [{ id: '1', api_name: 'id' }] };
      }
      const [, size, from] = / limit (\d+)(?: offset (\d+))?$/.exec(body.select_query)!;
      const { ids, more } = take(Number(from ?? 0), Number(size));
      return { data: ids.map((id) => ({ id })), info: { count: ids.length, more_records: more } };
    },
  },
};

/** The apps whose service gives all records that it gives in one answer */
const single = ['BambooHR', 'Trello'];
const paged = Object.keys(apps).filter((name) => !single.includes(name));

const context: any = {
  conn_opts: {
    token: 'fixture',
    url: 'https://service.example.com',
    instance_url: 'https://service.example.com',
    cloud_id: 'fixture',
    company_domain: 'fixture',
    instance_type: 'quickbooks',
    key: 'fixture',
    realm_id: 'fixture',
    shop: 'fixture',
  },
};

const start = (name: string, state: TService) => {
  app = apps[name];
  service = state;
  pages = 0;
  return app.search(context, undefined, { table: app.table });
};

/**
 * Reads a search as the module does: a block with fewer records than asked for is the last one.  Returns the numbers of
 * the records in their order in the service.
 */
const read = async (name: string, state: TService, blockSize = 1000): Promise<number[]> => {
  const next = await start(name, state);
  const ids: number[] = [];
  for (let calls = 0; calls < 100; calls++) {
    const block = await next(context, blockSize);
    const column = app.id ?? 'id';
    // a block without records can be an empty object
    if (block && Object.keys(block).length && !Array.isArray(block[column])) {
      throw new Error(`the block has no column "${column}"`);
    }
    const found: number[] = (block?.[column] ?? []).map(Number);
    expect(found.length).toBeLessThanOrEqual(blockSize);
    ids.push(...found);
    if (found.length < blockSize) {
      // Asana gives the newest tasks first
      return name === 'Asana' ? ids.reverse() : ids;
    }
  }
  throw new Error('the search does not end');
};

const numbers = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

const realFetch = global.fetch;
const realRequest = http.request;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (part) => parts.push(part));
    req.on('end', () => {
      // loading an app can block this process for longer than the server keeps an idle connection
      res.setHeader('Connection', 'close');
      res.setHeader('Content-Type', 'application/json');
      try {
        const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
        const text = Buffer.concat(parts).toString();
        const answer = app.answer({
          path: pathname,
          params: Object.fromEntries(searchParams),
          body: text && JSON.parse(text),
        });
        res.end(JSON.stringify(answer));
      } catch (error) {
        res.statusCode = 400;
        res.end(JSON.stringify({ err: 'REFUSED', desc: error.message, message: error.message }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  // every request goes to the server above, whichever client makes it
  jest.spyOn(global, 'fetch').mockImplementation((input: any, init?: any) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const { agent, dispatcher, ...rest } = init ?? {};
    return realFetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: input.method,
      ...rest,
    });
  });
  // no name is looked up and no other address is asked, whatever a client does
  const refuse = () => {
    throw new Error('the test allows only requests to its own server');
  };
  jest.spyOn(dns, 'lookup').mockImplementation(refuse as any);
  jest.spyOn(http, 'request').mockImplementation(refuse as any);
  jest.spyOn(https, 'request').mockImplementation(((options: any, callback: any) =>
    realRequest(
      {
        method: options.method,
        path: options.path,
        headers: Object.fromEntries(
          Object.entries(options.headers ?? {}).filter(([name]) => name.toLowerCase() !== 'host')
        ) as any,
        host: '127.0.0.1',
        port,
      },
      callback
    )) as any);
});
afterEach(() => jest.restoreAllMocks());

describe.each(paged)('%s', (name) => {
  const { page } = apps[name];

  it.each([1000, 2500])(
    'gives the records of all pages, in blocks of %i records',
    async (blockSize) => {
      const total = 2 * page + 50;
      expect(await read(name, { total }, blockSize)).toEqual(numbers(total));
    }
  );

  it.each([1000, 2500])(
    'ends after one page that is full, in blocks of %i records',
    async (blockSize) => {
      expect(await read(name, { total: page }, blockSize)).toEqual(numbers(page));
    }
  );

  it.each([1000, 2500])(
    'ends at a last page without new records, in blocks of %i records',
    async (blockSize) => {
      // the third request of Asana gives the last task of the second one again, and no other
      const total = name === 'Asana' ? 2 * page - 1 : 2 * page;
      expect(await read(name, { total, isLastPageEmpty: true }, blockSize)).toEqual(numbers(total));
      expect(pages).toBe(3);
    }
  );

  it.each([1000, 2500])(
    'gives an error if the second page is refused, in blocks of %i records',
    async (blockSize) => {
      // read() returns only if a block is smaller than asked for, which would be the end of the records
      await expect(read(name, { total: 2 * page + 50, refused: 2 }, blockSize)).rejects.toThrow();
      expect(pages).toBe(2);
    }
  );
});

describe('BambooHR, whose service gives all employees in one answer', () => {
  it.each([
    [0, 1000],
    [1000, 1000],
    [2050, 1000],
    [2050, 2500],
  ])('gives all of %i employees, in blocks of %i records', async (total, blockSize) => {
    expect(await read('BambooHR', { total }, blockSize)).toEqual(numbers(total));
    expect(pages).toBe(1);
  });

  it('gives an error if the answer is refused', async () => {
    await expect(read('BambooHR', { total: 2050, refused: 1 })).rejects.toThrow();
    expect(pages).toBe(1);
  });
});

describe('Trello, whose service gives at most 1000 cards of a list', () => {
  it.each([
    [0, 1000],
    [999, 1000],
    [999, 2500],
  ])('gives all of %i cards, in blocks of %i records', async (total, blockSize) => {
    expect(await read('Trello', { total }, blockSize)).toEqual(numbers(total));
    expect(pages).toBe(1);
  });

  // the answer does not say if a list with 1000 cards has more
  it.each([
    [1000, 1000],
    [1000, 2500],
    [1200, 1000],
    [1200, 2500],
  ])('gives an error for a list of %i cards, in blocks of %i records', async (total, blockSize) => {
    await expect(read('Trello', { total }, blockSize)).rejects.toThrow(/can be incomplete/);
  });

  it('gives an error if the answer is refused', async () => {
    await expect(read('Trello', { total: 999, refused: 1 })).rejects.toThrow();
    expect(pages).toBe(1);
  });
});
