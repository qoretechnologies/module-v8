// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { freshdeskClient } from '../apps/freshdesk/client';
import { searchFreshdeskRecords } from '../apps/freshdesk/helpers/record-based/search-records';

const context: any = { conn_opts: { token: 'fixture', subdomain: 'fixture' } };

/** The records of the service: their numbers count from 1 */
const numbers = (from: number, count: number, total: number) =>
  Array.from({ length: Math.max(0, Math.min(count, total - from)) }, (_, i) => from + i + 1);

/** Reads a search as the module does: a block with fewer records than asked for is the last one */
const read = async (search: any, options: any, blockSize = 1000, where?: any) => {
  const next = await search(context, where, options);
  const ids: number[] = [];
  for (let calls = 0; calls < 100; calls++) {
    const block = await next(context, blockSize);
    const found: number[] = (block?.id ?? []).map(Number);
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
  { search: any; options: any; page: number; serve: (total: number) => jest.SpyInstance }
> = {
  Freshdesk: {
    search: searchFreshdeskRecords,
    options: { table: 'Tickets' },
    page: 100,
    serve: (total) =>
      jest.spyOn(freshdeskClient, 'get').mockImplementation(async (_path: string, options: any) => {
        const size = Number(options.params.per_page);
        return numbers((Number(options.params.page) - 1) * size, size, total).map((id) => ({
          id,
        })) as any;
      }),
  },
};

afterEach(() => jest.restoreAllMocks());

describe.each(Object.keys(apps))('%s record search', (name) => {
  const { search, options, page, serve } = apps[name];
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
    expect(requests).toHaveBeenCalledTimes(2);
  });
});

it('asks Freshdesk for pages of one size', async () => {
  const requests = apps.Freshdesk.serve(300);
  await read(searchFreshdeskRecords, { table: 'Tickets', limit: 150 });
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
  const next: any = await searchFreshdeskRecords(context, undefined as any, { table: 'Tickets' });
  const first = next(context, 10);
  await expect(next(context, 10)).rejects.toThrow('start the search again');
  answer([{ id: 1 }]);
  await first;
  await expect(next(context, 10)).rejects.toThrow('start the search again');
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
