// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { baserowClient } from '../apps/baserow/client';
import * as baserowTables from '../apps/baserow/helpers/record-based/constants';
import { searchBaserowRecords } from '../apps/baserow/helpers/record-based/search-records';

const context: any = { conn_opts: { token: 'fixture', url: 'https://example.invalid' } };

/** The client, whose request() is private: every request of the app goes through it */
const client: any = baserowClient;

type TPage = { page: number; size: number };

/**
 * Connects the app to a table with the given number of records, whose ids count from 1.  As the service does, it refuses
 * a page after the last one and a size above 200.  Returns the requests.
 */
const serve = (
  total: number,
  change: (answer: any, request: TPage) => any = (answer) => answer
) => {
  const requests: TPage[] = [];
  jest.spyOn(baserowTables, 'getBaserowTableIdByName').mockResolvedValue(7);
  jest.spyOn(client, 'request').mockImplementation(async ({ params }: any) => {
    const request = { page: Number(params.page), size: Number(params.size) };
    requests.push(request);
    const { page, size } = request;
    const from = (page - 1) * size;
    if (!(page >= 1) || !(size >= 1) || size > 200 || (page > 1 && from >= total)) {
      throw new Error(`refused: page ${page} with ${size} records`);
    }
    const results = Array.from({ length: Math.min(size, total - from) }, (_, i) => ({
      id: from + i + 1,
    }));
    return change({ count: total, results }, request);
  });
  return requests;
};

const start = (options: any = {}): Promise<any> =>
  searchBaserowRecords(context, undefined as any, { table: 'items', ...options }) as any;

const ids = async (next: any, blockSize: number): Promise<number[]> =>
  (await next(context, blockSize))?.id ?? [];

/** The numbers of the first records */
const count = (total: number) => Array.from({ length: total }, (_, i) => i + 1);

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Baserow record search', () => {
  const totals = [0, 1, 199, 200, 201, 400, 1000, 1001, 2500, 4500];
  const limits = [undefined, 1, 100, 200, 201, 250, 300, 1000];

  describe.each([7, 100, 250, 1000])('in blocks of %p', (blockSize) => {
    it.each(totals.flatMap((total) => limits.map((limit) => [total, limit])))(
      'gives the first records of %p, with limit %p',
      async (total, limit) => {
        const requests = serve(total!);
        const next = await start(limit ? { limit } : {});
        const expected = count(Math.min(total!, limit ?? total!));
        const records: number[] = [];
        while (records.length < expected.length) {
          const block = await ids(next, blockSize);
          // only the last block has fewer records than asked for
          expect(block).toHaveLength(Math.min(blockSize, expected.length - records.length));
          records.push(...block);
        }
        expect(records).toEqual(expected);
        // the end stays the end
        expect(await next(context, blockSize)).toBeNull();
        expect(await next(context, blockSize)).toBeNull();
        // every page once, in its order, in one size
        const size = Math.min(200, limit ?? 200);
        const pages = Math.max(1, Math.ceil(expected.length / size));
        expect(requests).toEqual(count(pages).map((page) => ({ page, size })));
      }
    );
  });

  it.each([[undefined], [600], [801]])(
    'gives every record once if the block size changes, with limit %p',
    async (limit) => {
      const total = 1001;
      const requests = serve(total);
      const next = await start(limit ? { limit } : {});
      const records: number[] = [];
      for (const blockSize of [7, 250, 1, 200, 450, 30, 1000, 7]) {
        records.push(...(await ids(next, blockSize)));
      }
      expect(records).toEqual(count(limit ?? total));
      expect(new Set(requests.map(({ size }) => size))).toEqual(new Set([200]));
    }
  );

  it.each([
    [7, 28],
    [200, 1],
    [250, 0],
    [1000, 0],
  ])('goes on at the same place after a failed request, in blocks of %p', async (size, blocks) => {
    let fail = true;
    const requests = serve(450, (answer, { page }) => {
      if (page === 2 && fail) {
        fail = false;
        throw new Error('try again');
      }
      return answer;
    });
    const next = await start();
    const records: number[] = [];
    for (let i = 0; i < blocks; ++i) {
      records.push(...(await ids(next, size)));
    }
    await expect(next(context, size)).rejects.toThrow('try again');
    for (let block = await ids(next, size); block.length; block = await ids(next, size)) {
      records.push(...block);
    }
    expect(records).toEqual(count(450));
    expect(requests.map(({ page }) => page)).toEqual([1, 2, 2, 3]);
  });

  it.each([
    ['without a count', { count: undefined }],
    ['with null as count', { count: null }],
    ['with a text as count', { count: '450' }],
    ['with a negative count', { count: -1 }],
    ['with a fraction as count', { count: 1.5 }],
    ['without records', { results: undefined }],
    ['with a hash instead of records', { results: {} }],
  ])('gives an error for an answer %s', async (_name, fields) => {
    serve(450, (answer, { page }) => (page === 2 ? { ...answer, ...fields } : answer));
    const next = await start();
    expect(await ids(next, 200)).toEqual(count(200));
    await expect(next(context, 200)).rejects.toThrow(
      'The answer for page 2 has no valid record count or no records'
    );
  });

  it('gives an error for an empty answer', async () => {
    serve(450, () => null);
    await expect((await start())(context, 200)).rejects.toThrow(
      'The answer for page 1 has no valid record count or no records'
    );
  });

  it('gives an error for a page with too few records before the last one', async () => {
    serve(450, (answer) => ({ ...answer, results: answer.results.slice(0, 150) }));
    await expect((await start())(context, 1000)).rejects.toThrow(
      'Page 1 has 150 records instead of 200, but it is not the last one'
    );
  });

  it('sends the order and the condition with every page', async () => {
    serve(450);
    const where: any = {
      exp: '==',
      args: [
        { type_code: 'field reference', field: 'name' },
        { type_code: 'value', value: 'a' },
      ],
    };
    const next: any = await searchBaserowRecords(context, where, {
      table: 'items',
      orderBy: { column: 'name', ascending: false },
    } as any);
    expect(await ids(next, 1000)).toEqual(count(450));
    const calls = (client.request as jest.Mock).mock.calls.map(([request]) => request);
    expect(calls).toHaveLength(3);
    for (const { path, method, params } of calls) {
      expect(path).toBe('database/rows/table/7');
      expect(method).toBe('GET');
      expect(params).toMatchObject({ user_field_names: 'true', order_by: '-name' });
      expect(JSON.parse(params.filters)).toEqual(JSON.parse(calls[0].params.filters));
    }
  });

  it('keeps two searches apart', async () => {
    serve(450);
    const first = await start();
    const second = await start({ limit: 250 });
    expect(await ids(first, 30)).toEqual(count(30));
    expect(await ids(second, 1000)).toEqual(count(250));
    expect(await ids(first, 1000)).toEqual(count(450).slice(30));
  });
});
