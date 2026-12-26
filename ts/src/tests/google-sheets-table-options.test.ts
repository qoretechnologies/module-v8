// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import deleteRow from '../apps/google-sheets/actions/delete-spreadsheet-row.action';
import * as sheetsClient from '../apps/google-sheets/helpers/constants';
import * as tables from '../apps/google-sheets/helpers/record-based/constants';
import { createGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/create-records';
import { deleteGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/delete-records';
import { searchGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/search-records';
import { updateGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/update-records';

/** A record call has its options as an argument; the context has only what the module gives to every call */
const context = { conn_name: 'test', conn_opts: { token: 'fixture' } } as any;

const rows = { exp: 'row-ids', args: [{ value: [2] }] } as any;

/** A fake spreadsheet with two sheets that have the same columns; records the sheet that each request names */
const createFakeClient = () => {
  const sheets = [
    { properties: { sheetId: 0, title: 'First', gridProperties: { rowCount: 2, columnCount: 2 } } },
    { properties: { sheetId: 7, title: 'Second', gridProperties: { rowCount: 2, columnCount: 2 } } },
  ];
  const requests: string[] = [];
  const values = [
    ['Name', 'Stock'],
    ['n', '1'],
  ];
  const ranged = async ({ range }: { range: string }) => {
    requests.push(`get ${range}`);
    return { data: { values: range.endsWith('!1:1') ? [values[0]] : values } };
  };
  return {
    requests,
    client: {
      spreadsheets: {
        get: async () => ({ data: { sheets } }),
        batchUpdate: async ({ requestBody }: any) => {
          // the API names a sheet by a number
          requests.push(`delete ${JSON.stringify(requestBody.requests[0].deleteDimension.range.sheetId)}`);
          return { data: {} };
        },
        values: {
          get: ranged,
          batchGet: async ({ ranges }: { ranges: string[] }) => ({
            data: {
              valueRanges: ranges.map((range) => {
                requests.push(`get ${range}`);
                return { range, values: [values[1]] };
              }),
            },
          }),
          append: async ({ range, requestBody }: any) => {
            requests.push(`append ${range} ${JSON.stringify(requestBody.values)}`);
            return { data: {} };
          },
          batchUpdate: async ({ requestBody }: any) => {
            requests.push(...requestBody.data.map((d: any) => `update ${d.range} ${JSON.stringify(d.values)}`));
            return { data: {} };
          },
        },
      },
    },
  };
};

describe('The sheet option of the Google Sheets tables', () => {
  let requests: string[];
  let lookup: jest.SpyInstance;

  beforeEach(() => {
    const fake = createFakeClient();
    requests = fake.requests;
    jest.spyOn(sheetsClient, 'createGoogleSheetsClient').mockReturnValue(fake.client as any);
    lookup = jest.spyOn(tables, 'getGoogleSheetsTableIdByName').mockResolvedValue('file');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** The four operations, each with the options of the call */
  const operations: [string, (ctx: any, opts: any) => Promise<any>, (title: string, id: string) => string][] = [
    [
      'create',
      (ctx, opts) => createGoogleSheetsRecords(ctx, { Name: ['a'], Stock: ['5'] }, opts),
      (title) => `append '${title}'!A3 [["a","5"]]`,
    ],
    [
      'update',
      (ctx, opts) => updateGoogleSheetsRecords(ctx, { Stock: '5' }, rows, opts),
      (title) => `update '${title}'!B2 [["5"]]`,
    ],
    ['delete', (ctx, opts) => deleteGoogleSheetsRecords(ctx, rows, opts), (_title, id) => `delete ${id}`],
  ];

  it.each(operations)('%s uses the sheet given in the options of the call', async (_name, run, expected) => {
    await run(context, { table: 'Sheet', sheet_id: '7' });
    expect(requests[requests.length - 1]).toBe(expected('Second', '7'));
  });

  it.each(operations)('%s accepts the first sheet, which has the ID 0', async (_name, run, expected) => {
    await run(context, { table: 'Sheet', sheet_id: '0' });
    expect(requests[requests.length - 1]).toBe(expected('First', '0'));
  });

  it.each(operations)('%s prefers the options of the call to those in the context', async (_name, run, expected) => {
    await run({ ...context, opts: { sheet_id: '0' } }, { table: 'Sheet', sheet_id: '7' });
    expect(requests[requests.length - 1]).toBe(expected('Second', '7'));
  });

  it.each(operations)('%s still takes a sheet from the context', async (_name, run, expected) => {
    await run({ ...context, opts: { sheet_id: '7' } }, { table: 'Sheet' });
    expect(requests[requests.length - 1]).toBe(expected('Second', '7'));
  });

  it.each(operations)('%s without a sheet is refused before any request', async (_name, run) => {
    await expect(run(context, { table: 'Sheet' })).rejects.toThrow('Options: sheet_id');
    expect(lookup).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  /** The two ways to delete rows */
  const deletions: [string, (sheet_id: string) => Promise<any>][] = [
    ['delete', (sheet_id) => deleteGoogleSheetsRecords(context, rows, { table: 'Sheet', sheet_id } as any)],
    [
      'the action that deletes a row',
      (sheet_id) =>
        (deleteRow as any).api_function({ spreadsheet_id: 'file', sheet_id, row_index: 2 }, {}, context),
    ],
  ];

  describe.each(deletions)('%s', (_name, run) => {
    it.each([
      ['a title', 'Second'],
      ['a space', ' '],
      ['a number with a letter', '7a'],
      ['an unknown number', '8'],
    ])('with %s as the sheet is refused and deletes nothing', async (_kind, sheet_id) => {
      await expect(run(sheet_id)).rejects.toThrow(`Sheet with ID ${sheet_id} not found in spreadsheet`);
      expect(requests).toEqual([]);
    });

    it.each(['7', '0'])('with the sheet %s deletes there', async (sheet_id) => {
      await run(sheet_id);
      expect(requests).toEqual([`delete ${sheet_id}`]);
    });
  });

  it('the action that deletes a row gives the title of the sheet', async () => {
    await expect(deletions[1][1]('7')).resolves.toMatchObject({
      success: true,
      sheet_id: '7',
      sheet_title: 'Second',
      deleted_row_index: 2,
    });
  });

  it('search uses the sheet given in the options of the call', async () => {
    const next = await searchGoogleSheetsRecords(context, rows, { table: 'Sheet', sheet_id: '7' } as any);
    const found = await next(context, 100);
    expect(found).toMatchObject({ _rowId: [2], Name: ['n'], Stock: ['1'] });
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((r) => r.startsWith("get 'Second'!"))).toBe(true);
  });

  it('search without a sheet is refused before any request', async () => {
    await expect(searchGoogleSheetsRecords(context, rows, { table: 'Sheet' } as any)).rejects.toThrow(
      'Options: sheet_id'
    );
    expect(lookup).not.toHaveBeenCalled();
  });
});
