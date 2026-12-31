// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import * as hubspotConstants from '../apps/hubspot/helpers/record-based/constants';
import * as hubspotRecordType from '../apps/hubspot/helpers/record-based/get-record-type';
import { searchHubspotRecords } from '../apps/hubspot/helpers/record-based/search-records';
import * as notionConstants from '../apps/notion/helpers/constants';
import { searchNotionRecords } from '../apps/notion/helpers/record-based/search-records';

const context: any = { conn_opts: { token: 'fixture' } };

/** What the service answers: the numbers of the records and the place of the next page, if it names one */
type TPage = { ids: number[]; next?: string };
/** The service: gives the page at a place; the first page has none */
type TService = (place: string | undefined, size: number) => TPage;

/** A service with the given number of records, which names a next page only if there is one */
const records =
  (total: number): TService =>
  (place, size) => {
    const from = Number(place ?? 0);
    const end = Math.min(total, from + size);
    return {
      ids: Array.from({ length: end - from }, (_, i) => from + i + 1),
      ...(end < total && { next: String(end) }),
    };
  };

/** A service that answers with exactly these pages */
const pages =
  (...list: number[][]): TService =>
  (place) => {
    const at = Number(place ?? 0);
    return { ids: list[at], ...(at + 1 < list.length && { next: String(at + 1) }) };
  };

const notionAnswer = ({ ids, next }: TPage): any => ({
  results: ids.map((id) => ({
    id: String(id),
    properties: {},
    created_time: '2026-01-01',
    last_edited_time: '2026-01-01',
  })),
  has_more: next !== undefined,
  next_cursor: next ?? null,
});

const hubspotAnswer = ({ ids, next }: TPage): any => ({
  results: ids.map((id) => ({ id: String(id), properties: {} })),
  ...(next !== undefined && { paging: { next: { after: next } } }),
});

const apps = {
  Notion: {
    search: searchNotionRecords,
    options: { table: 'Tasks' },
    answer: notionAnswer,
    /** Connects the app to a function that gets the place and the size of a page; returns the requests */
    connect: (get: (place: string | undefined, size: number) => any) => {
      const places: (string | undefined)[] = [];
      jest
        .spyOn(notionConstants, 'getNotionDataSourceByTitle')
        .mockResolvedValue({ id: 'd', properties: {} } as any);
      jest.spyOn(notionConstants, 'createNotionClient').mockReturnValue({
        dataSources: {
          query: async (params: any) => {
            places.push(params.start_cursor);
            return get(params.start_cursor, params.page_size);
          },
        },
      } as any);
      return places;
    },
  },
  HubSpot: {
    search: searchHubspotRecords,
    options: { table: 'contacts' },
    answer: hubspotAnswer,
    connect: (get: (place: string | undefined, size: number) => any) => {
      const places: (string | undefined)[] = [];
      jest.spyOn(hubspotConstants, 'getHubspotCustomObjectNameToIdMap').mockResolvedValue({});
      jest
        .spyOn(hubspotRecordType, 'getHubspotRecordType')
        .mockResolvedValue({ fields: {} } as any);
      jest.spyOn(QorusRequest, 'post').mockImplementation(async (request: any) => {
        places.push(request.data.after);
        return { data: await get(request.data.after, request.data.limit) } as any;
      });
      return places;
    },
  },
};

/** Calls the search's function for blocks a fixed number of times, also after its last block */
const read = async (next: any, blockSize: number, calls: number) => {
  const blocks: (number[] | null)[] = [];
  for (let i = 0; i < calls; ++i) {
    const block = await next(context, blockSize);
    blocks.push(block && block.id.map(Number));
  }
  return blocks;
};

const count = (total: number) => Array.from({ length: total }, (_, i) => i + 1);

afterEach(() => {
  jest.restoreAllMocks();
});

describe.each(Object.keys(apps) as (keyof typeof apps)[])('%s record search', (name) => {
  const { search, options, answer, connect } = apps[name];
  const start = (limit?: number): Promise<any> =>
    search(context, undefined as any, { ...options, ...(limit && { limit }) } as any) as any;
  const serve = (service: TService) => connect((place, size) => answer(service(place, size)));

  // records, limit, block size, expected records, expected requests
  it.each([
    [0, undefined, 1000, 0, 1],
    [1, undefined, 1000, 1, 1],
    [30, undefined, 1000, 30, 1],
    [30, undefined, 10, 30, 3],
    [30, undefined, 30, 30, 1],
    [30, 10, 1000, 10, 1],
    [30, 30, 1000, 30, 1],
    [30, 100, 1000, 30, 1],
    [30, 100, 10, 30, 3],
    [30, 2500, 7, 30, 5],
    [100, undefined, 1000, 100, 1],
    [100, 100, 1000, 100, 1],
    [101, undefined, 1000, 101, 2],
    [101, 100, 100, 100, 1],
    [250, undefined, 1000, 250, 3],
    [250, 150, 1000, 150, 2],
    [250, 200, 100, 200, 2],
    [250, 2500, 100, 250, 3],
  ])(
    'with %p records, limit %p and blocks of %p gives %p records with %p requests',
    async (total, limit, blockSize, expected, requests) => {
      const places = serve(records(total as number));
      const blocks = await read(await start(limit), blockSize as number, requests! + 4);
      expect(blocks.flatMap((block) => block ?? [])).toEqual(count(expected as number));
      expect(places).toHaveLength(requests as number);
      // the end stays the end
      expect(blocks.slice(-4)).toEqual([null, null, null, null]);
    }
  );

  it('ends at an empty last page', async () => {
    const places = serve(pages([1, 2], []));
    expect(await read(await start(), 2, 5)).toEqual([[1, 2], null, null, null, null]);
    expect(places).toEqual([undefined, '1']);
  });

  it('goes on after a page with fewer records than asked for', async () => {
    const places = serve(pages([1], [], [2, 3], [4]));
    expect(await read(await start(), 100, 3)).toEqual([[1, 2, 3, 4], null, null]);
    expect(places).toEqual([undefined, '1', '2', '3']);
  });

  // a caller that takes a block with fewer records than asked for as the last one, as the module does
  it.each(
    [0, 1, 99, 100, 101, 250, 1000].flatMap((total) =>
      [undefined, 30, 100, 150, 1000].flatMap((limit) =>
        [7, 100, 101, 250, 1000].map((blockSize) => [total, limit, blockSize] as const)
      )
    )
  )('of %p records, limit %p, in blocks of %p has full blocks before the last', async (total, limit, blockSize) => {
    const sizes: number[] = [];
    const places = connect((place, size) => {
      sizes.push(size);
      return answer(records(total)(place, size));
    });
    const next = await start(limit);
    const expected = count(Math.min(total, limit ?? total));
    const found: number[] = [];
    for (let i = 0; i <= expected.length; ++i) {
      const block = await next(context, blockSize);
      const ids: number[] = block?.id.map(Number) ?? [];
      found.push(...ids);
      if (ids.length < blockSize) {
        break;
      }
    }
    expect(found).toEqual(expected);
    // no request more than needed, and no record more than the limit
    const size = Math.min(blockSize, 100);
    expect(places).toHaveLength(Math.max(1, Math.ceil(expected.length / size)));
    expect(Math.max(...sizes)).toBeLessThanOrEqual(size);
    if (limit) {
      expect(sizes.reduce((sum, i) => sum + i, 0)).toBeLessThanOrEqual(Math.max(limit, size));
    }
    // the end stays the end
    expect(await read(next, blockSize, 2)).toEqual([null, null]);
    expect(places).toHaveLength(Math.max(1, Math.ceil(expected.length / size)));
  });

  it('gives an error if a later page of a block is refused, and then the whole block', async () => {
    let fail = true;
    const places = connect((place, size) => {
      if (place === '100' && fail) {
        fail = false;
        throw new Error('try again');
      }
      return answer(records(1050)(place, size));
    });
    const next = await start();
    await expect(next(context, 1000)).rejects.toThrow('try again');
    expect(await read(next, 1000, 3)).toEqual([count(1000), count(1050).slice(1000), null]);
    expect(places.filter((place) => place === '100')).toHaveLength(2);
    expect(places).toHaveLength(12);
  });

  it('gives every record once if the block size changes', async () => {
    const places = serve(records(1000));
    const next = await start();
    const found: (number[] | null)[] = [];
    for (const size of [7, 250, 1, 100, 450, 30, 1000]) {
      found.push(...(await read(next, size, 1)));
    }
    expect(found.map((block) => block?.length)).toEqual([7, 250, 1, 100, 450, 30, 162]);
    expect(found.flat()).toEqual(count(1000));
    expect(new Set(places).size).toBe(places.length);
  });

  it('gives an error for an answer without a list of records', async () => {
    connect((place, size) =>
      place ? { ...answer({ ids: [] }), results: undefined } : answer(records(150)(place, size))
    );
    await expect((await start())(context, 1000)).rejects.toThrow('The answer has no list of records');
  });

  it('gives an error if the next page is the same again', async () => {
    const places = connect(() => answer({ ids: [], next: '1' }));
    await expect((await start())(context, 1000)).rejects.toThrow(
      'The service names the same page as the next one again'
    );
    expect(places).toEqual([undefined, '1']);
  });

  it('gives an error if a page names an earlier page', async () => {
    const positions = ['1', '2', '1', '2', '1'];
    const places = connect(() => {
      const next = positions.shift();
      if (!next) {
        throw new Error('the search went on');
      }
      return answer({ ids: [], next });
    });
    await expect((await start())(context, 1000)).rejects.toThrow(
      'The service names the same page as the next one again'
    );
    expect(places).toEqual([undefined, '1', '2']);
  });

  it('asks for the same page again after an error', async () => {
    let fail = true;
    const places = connect((place, size) => {
      if (place === '100' && fail) {
        fail = false;
        throw new Error('try again');
      }
      return answer(records(150)(place, size));
    });
    const next = await start();
    expect(await next(context, 100)).toMatchObject({ id: count(100).map(String) });
    await expect(next(context, 100)).rejects.toThrow('try again');
    const rest = await read(next, 100, 3);
    expect(rest).toEqual([count(150).slice(100), null, null]);
    expect(places).toEqual([undefined, '100', '100']);
  });

  it('ends with an error if a block is given up before it is read', async () => {
    let release = () => {};
    const places = connect(async (place, size) => {
      if (place === '100') {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return answer(records(1000)(place, size));
    });
    const next = await start();
    expect(await next(context, 100)).toMatchObject({ id: count(100).map(String) });
    // the caller of this block does not wait for it, as after its time limit
    const givenUp = next(context, 100);
    await new Promise(setImmediate);
    const message = 'A block of records was not read in time; start the search again';
    await expect(next(context, 100)).rejects.toThrow(message);
    release();
    expect(await givenUp).toMatchObject({ id: count(200).slice(100).map(String) });
    // its records are missing for the caller, so no further block may come
    await expect(next(context, 100)).rejects.toThrow(message);
    expect(places).toEqual([undefined, '100']);
  });

  it('keeps the places of two searches apart', async () => {
    serve(records(3));
    const first = await start();
    const second = await start();
    expect(await read(first, 2, 3)).toEqual([[1, 2], [3], null]);
    expect(await read(second, 2, 3)).toEqual([[1, 2], [3], null]);
  });
});

describe('an answer that names no place for a next page is the last one', () => {
  const page = { ids: [1, 2] };

  it.each([
    ['without the field has_more', { has_more: undefined, next_cursor: undefined }],
    ['with has_more, but no cursor', { has_more: true, next_cursor: null }],
    ['with has_more, but an empty cursor', { has_more: true, next_cursor: '' }],
    ['with a cursor, but no more records', { has_more: false, next_cursor: '1' }],
  ])('Notion: %s', async (_name, fields) => {
    const places = apps.Notion.connect(() => ({ ...notionAnswer(page), ...fields }));
    const next = await searchNotionRecords(context, undefined as any, apps.Notion.options as any);
    expect(await read(next, 100, 3)).toEqual([[1, 2], null, null]);
    expect(places).toHaveLength(1);
  });

  it.each([
    ['without the field paging', {}],
    ['with an empty field paging', { paging: {} }],
    ['with a next page without a place', { paging: { next: {} } }],
  ])('HubSpot: %s', async (_name, fields) => {
    const places = apps.HubSpot.connect(() => ({ ...hubspotAnswer(page), ...fields }));
    const next = await searchHubspotRecords(context, undefined as any, apps.HubSpot.options as any);
    expect(await read(next, 100, 3)).toEqual([[1, 2], null, null]);
    expect(places).toHaveLength(1);
  });
});

describe('a Notion query with more records than Notion gives for one query', () => {
  const incomplete = {
    request_status: { type: 'incomplete', incomplete_reason: 'query_result_limit_reached' },
  };
  /** More than 200 records match, but the service stops after 200 and says so */
  const connect = () =>
    apps.Notion.connect((place, size) => {
      const page = notionAnswer(records(200)(place, size));
      return page.has_more ? page : { ...page, ...incomplete };
    });
  const start = (limit?: number): Promise<any> =>
    searchNotionRecords(
      context,
      undefined as any,
      {
        ...apps.Notion.options,
        ...(limit && { limit }),
      } as any
    ) as any;
  const message =
    'The search matches more records than Notion gives for one query (10,000 by default); ' +
    'narrow the search with a condition, or set a limit';

  it.each([[undefined], [201], [2500]])(
    'gives a full last page and then an error, with limit %p',
    async (limit) => {
      const places = connect();
      const next = await start(limit);
      expect(await read(next, 100, 2)).toEqual([count(100), count(200).slice(100)]);
      await expect(next(context, 100)).rejects.toThrow(message);
      // it stays an error, without another request
      await expect(next(context, 100)).rejects.toThrow(message);
      expect(places).toEqual([undefined, '100']);
    }
  );

  // the caller takes a block with fewer records than it asked for as the last one
  it.each([
    [7, undefined, 28],
    [7, 201, 28],
    [101, undefined, 1],
    [1000, undefined, 0],
    [1000, 201, 0],
    [1000, 2500, 0],
  ])(
    'gives an error instead of a short last page, with blocks of %p and limit %p',
    async (blockSize, limit, blocks) => {
      const places = connect();
      const next = await start(limit);
      expect(await read(next, blockSize, blocks)).toEqual(
        Array.from({ length: blocks }, (_, i) => count(200).slice(i * blockSize, (i + 1) * blockSize))
      );
      await expect(next(context, blockSize)).rejects.toThrow(message);
      await expect(next(context, blockSize)).rejects.toThrow(message);
      expect(places).toHaveLength(Math.ceil(200 / Math.min(blockSize, 100)));
    }
  );

  it.each([
    [150, 100, 2],
    [200, 100, 2],
    [200, 1000, 2],
    [200, 7, 29],
  ])('gives no error if limit %p is reached, with blocks of %p', async (limit, size, requests) => {
    const places = connect();
    const blocks = await read(await start(limit), size, requests + 2);
    expect(blocks.flatMap((block) => block ?? [])).toEqual(count(limit));
    expect(blocks.slice(-2)).toEqual([null, null]);
    expect(places).toHaveLength(requests);
  });

  it('gives an error for an empty last page as well', async () => {
    const places = apps.Notion.connect((place) =>
      place
        ? { ...notionAnswer({ ids: [] }), ...incomplete }
        : notionAnswer({ ids: count(100), next: '100' })
    );
    const next = await start();
    expect(await read(next, 100, 1)).toEqual([count(100)]);
    await expect(next(context, 100)).rejects.toThrow(message);
    await expect(next(context, 100)).rejects.toThrow(message);
    expect(places).toEqual([undefined, '100']);
  });

  it.each([100, 1000])('gives no error for a complete answer, with blocks of %p', async (size) => {
    const places = apps.Notion.connect((place, pageSize) => ({
      ...notionAnswer(records(150)(place, pageSize)),
      request_status: { type: 'complete' },
    }));
    expect(await read(await start(), size, 4)).toEqual(
      size === 100 ? [count(100), count(150).slice(100), null, null] : [count(150), null, null, null]
    );
    expect(places).toHaveLength(2);
  });
});
