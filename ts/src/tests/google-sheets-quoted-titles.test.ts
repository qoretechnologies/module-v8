// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import addSpreadsheetColumn from '../apps/google-sheets/actions/add-spreadsheet-column.action';
import addSpreadsheetRows from '../apps/google-sheets/actions/add-spreadsheet-rows.action';
import createWorksheet from '../apps/google-sheets/actions/create-worksheet.action';
import formatSpreadsheetRows from '../apps/google-sheets/actions/format-spreadsheet-rows.action';
import updateSpreadsheetRows from '../apps/google-sheets/actions/update-spreadsheet-rows.action';
import * as sheetsClient from '../apps/google-sheets/helpers/constants';
import { getGoogleSheetHeadersAllowedValues } from '../apps/google-sheets/helpers/get-headers-allowed-values';
import { getSheetRowsOptions } from '../apps/google-sheets/helpers/get-sheet-rows-options';
import * as tables from '../apps/google-sheets/helpers/record-based/constants';
import { createGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/create-records';
import { getGoogleSheetsRecordType } from '../apps/google-sheets/helpers/record-based/get-record-type';
import { searchGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/search-records';
import { updateGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/update-records';

const opts = { spreadsheet_id: 'file', sheet_id: '7' };
const context = { conn_name: 'test', conn_opts: { token: 'fixture' }, opts } as any;
const rows = { exp: 'row-ids', args: [{ value: [2] }] } as any;
const recordOpts = { table: 'Sheet', sheet_id: '7' } as any;

const HEADERS = ['Name', 'Colour'];

/** A fake spreadsheet with one sheet; records every range in A1 notation that it gets */
const createFakeClient = (title: string) => {
  const ranges: string[] = [];
  const values = (range: string) => {
    ranges.push(range);
    return range.endsWith('!1:1') ? [HEADERS] : [HEADERS, ['m', 'red']];
  };
  const cells = (row: string[]) => ({
    values: row.map((v) => ({ formattedValue: v, effectiveValue: { stringValue: v } })),
  });
  return {
    ranges,
    client: {
      spreadsheets: {
        get: async (request: any) => {
          ranges.push(...(request.ranges ?? []));
          return {
            data: {
              sheets: [
                { properties: { sheetId: 7, title }, data: [{ rowData: [cells(HEADERS), cells(['m', 'red'])] }] },
                // the worksheet that is created
                { properties: { sheetId: 8, title: 'new' } },
              ],
            },
          };
        },
        batchUpdate: async () => ({ data: { replies: [{ addSheet: { properties: { sheetId: 8 } } }] } }),
        values: {
          get: async ({ range }: any) => ({ data: { values: values(range) } }),
          batchGet: async (request: any) => ({
            data: { valueRanges: request.ranges.map((range: string) => ({ range, values: values(range) })) },
          }),
          append: async ({ range }: any) => ({ data: { updates: { updatedRange: values(range) && range } } }),
          update: async ({ range }: any) => ({ data: { updatedRange: values(range) && range } }),
          batchUpdate: async ({ requestBody }: any) => {
            requestBody.data.forEach((d: any) => ranges.push(d.range));
            return { data: { responses: [] } };
          },
        },
      },
    },
  };
};

const action = (a: any, data: Record<string, any>) => a.api_function({ ...opts, ...data }, {}, context);

/** Every function that names a sheet in a range, and the cells of the ranges in the order of the requests */
const functions: [string, (title: string) => Promise<any>, string[]][] = [
  [
    'create records',
    () => createGoogleSheetsRecords(context, { Name: ['a'], Colour: ['b'] }, recordOpts),
    ['!1:1', '', '!A3'],
  ],
  [
    'search records',
    () => searchGoogleSheetsRecords(context, rows, recordOpts),
    ['!1:1', '!A2:B2'],
  ],
  [
    'update records',
    () =>
      updateGoogleSheetsRecords(
        context,
        { Colour: 'blue' },
        rows,
        recordOpts
      ),
    ['!1:1', '!B2'],
  ],
  ['the fields of a table', () => getGoogleSheetsRecordType(context, 'Sheet', recordOpts), ['']],
  ['the options of the rows', () => getSheetRowsOptions(context), ['']],
  ['the list of the columns', () => getGoogleSheetHeadersAllowedValues(context), ['!1:1']],
  ['add rows', () => action(addSpreadsheetRows, { rows: [{ Name: 'a' }] }), ['!1:1', '', '!A3']],
  [
    'add rows at the start',
    () => action(addSpreadsheetRows, { rows: [{ Name: 'a' }], insert_at_start: true }),
    ['!1:1', '', '!A2:B2'],
  ],
  [
    'update rows',
    () => action(updateSpreadsheetRows, { rows: [{ row_index: 2, Name: 'a' }] }),
    ['!1:1', '', '!A2'],
  ],
  ['format rows', () => action(formatSpreadsheetRows, { rows: [2], bold: true }), ['']],
  ['add a column', () => action(addSpreadsheetColumn, { column_title: 'Size', column_index: 2 }), ['!C1', '!1:1']],
  ['create a worksheet', (title) => action(createWorksheet, { title: `${title}2`, headers: HEADERS }), ['!A1:B1']],
];

describe('The title of a sheet in A1 notation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const start = (title: string) => {
    const fake = createFakeClient(title);
    jest.spyOn(sheetsClient, 'createGoogleSheetsClient').mockReturnValue(fake.client as any);
    jest.spyOn(tables, 'getGoogleSheetsTableIdByName').mockResolvedValue('file');
    return fake.ranges;
  };

  describe.each([
    ['with a space and quotes', "Q1 'plan'", "Q1 ''plan''"],
    ['like the name of a cell', 'Q1', 'Q1'],
    ['with an exclamation mark', 'Go! 1:1', 'Go! 1:1'],
  ])('a title %s', (_kind, title, quoted) => {
    it.each(functions)('%s', async (name, run, cells) => {
      const ranges = start(title);
      await run(title);
      const sheet = name === 'create a worksheet' ? `'${quoted}2'` : `'${quoted}'`;
      expect(ranges).toEqual(cells.map((range) => `${sheet}${range}`));
    });
  });

  it('a worksheet with more than 26 columns', async () => {
    const ranges = start('Wide');
    await action(createWorksheet, { title: 'New', headers: Array.from({ length: 28 }, (_v, i) => `c${i}`) });
    expect(ranges).toEqual(["'New'!A1:AB1"]);
  });
});
