// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { baserowClient } from '../apps/baserow/client';
import * as baserowTables from '../apps/baserow/helpers/record-based/constants';
import { createBaserowRecords } from '../apps/baserow/helpers/record-based/create-records';
import { deleteBaserowRecords } from '../apps/baserow/helpers/record-based/delete-records';
import { updateBaserowRecords } from '../apps/baserow/helpers/record-based/update-records';

const context: any = { conn_opts: { token: 'fixture', url: 'https://example.invalid' } };
const opts: any = { table: 'items' };

/** The numbers of the first rows */
const count = (total: number) => Array.from({ length: total }, (_, i) => i + 1);

/**
 * Connects the app to a table with this number of rows that match.  As the service does, it refuses a page or a batch
 * of more than 200 rows, a page after the last one, and an empty batch.  Returns the batches that it has taken.
 */
const serve = (total: number, refuseBatch = Infinity) => {
  const batches: any[][] = [];
  jest.spyOn(baserowTables, 'getBaserowTableIdByName').mockResolvedValue(7);
  jest.spyOn(baserowClient as any, 'request').mockImplementation(async (request: any) => {
    const { method, path, params, body } = request;
    if (method === 'GET') {
      const [page, size] = [Number(params.page), Number(params.size)];
      const from = (page - 1) * size;
      if (!(size >= 1) || size > 200 || (page > 1 && from >= total)) {
        throw new Error(`refused: page ${page} with ${size} rows`);
      }
      return {
        count: total,
        results: count(total)
          .slice(from, from + size)
          .map((id) => ({ id })),
      };
    }
    const items: any[] = body.items;
    if (!/\/table\/7\/batch/.test(path) || !items.length || items.length > 200) {
      throw new Error(`refused: ${items.length} rows for ${path}`);
    }
    if (batches.length === refuseBatch) {
      throw new Error('refused: no more');
    }
    batches.push(items);
    const first = batches.length * 1000;
    return { items: items.map((item, i) => ({ id: first + i, ...item })) };
  });
  return batches;
};
const sizes = (batches: any[][]) => batches.map((batch) => batch.length);
const TOTALS: [number, number[]][] = [
  [1, [1]],
  [200, [200]],
  [201, [200, 1]],
  [501, [200, 200, 101]],
  [1000, [200, 200, 200, 200, 200]],
];

afterEach(() => jest.restoreAllMocks());

describe('Baserow records in several batches', () => {
  it.each(TOTALS)('changes all of %p rows that match', async (total, expected) => {
    const batches = serve(total);
    expect(await updateBaserowRecords(context, { name: 'n' }, undefined as any, opts)).toBe(total);
    expect(sizes(batches)).toEqual(expected);
    expect(batches.flat()).toEqual(count(total).map((id) => ({ id, name: 'n' })));
  });

  it.each(TOTALS)('deletes all of %p rows that match', async (total, expected) => {
    const batches = serve(total);
    expect(await deleteBaserowRecords(context, undefined as any, opts)).toBe(total);
    expect(sizes(batches)).toEqual(expected);
    expect(batches.flat()).toEqual(count(total));
  });

  it.each(TOTALS)(
    'creates all of %p rows and gives them in their order',
    async (total, expected) => {
      const batches = serve(0);
      const result: any = await createBaserowRecords(context, { name: count(total) }, opts);
      expect(sizes(batches)).toEqual(expected);
      expect(result.name).toEqual(count(total));
      expect(new Set(result.id).size).toBe(total);
    }
  );

  it('sends nothing if no row matches', async () => {
    const batches = serve(0);
    expect(await updateBaserowRecords(context, { name: 'n' }, undefined as any, opts)).toBe(0);
    expect(await deleteBaserowRecords(context, undefined as any, opts)).toBe(0);
    expect(batches).toEqual([]);
  });

  it.each([
    ['updated', () => updateBaserowRecords(context, { name: 'n' }, undefined as any, opts)],
    ['deleted', () => deleteBaserowRecords(context, undefined as any, opts)],
    ['created', () => createBaserowRecords(context, { name: count(501) }, opts)],
  ])('says how many rows were %s when a later batch fails', async (done, call) => {
    serve(501, 2);
    await expect(call()).rejects.toThrow(
      `400 of 501 rows were ${done} before the error: Error: refused: no more`
    );
    jest.restoreAllMocks();
    serve(501, 0);
    await expect(call()).rejects.toThrow(/^Failed to .*: Error: refused: no more$/);
  });
});
