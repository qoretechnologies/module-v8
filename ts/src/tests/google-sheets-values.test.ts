// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// 0 and false are values: they are stored as they are given, unlike a field that is not given
import { AddGoogleSheetsSpreadsheetRows } from '../apps/google-sheets/actions';
import * as sheetsConstants from '../apps/google-sheets/helpers/constants';
import * as sheetsTables from '../apps/google-sheets/helpers/record-based/constants';
import { createGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/create-records';
import { updateGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/update-records';

afterEach(() => jest.restoreAllMocks());

let written: any[];

beforeEach(() => {
  written = [];
  jest.spyOn(sheetsTables, 'getGoogleSheetsTableIdByName').mockResolvedValue('f');
  jest.spyOn(sheetsConstants, 'createGoogleSheetsClient').mockReturnValue({
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { sheetId: 7, title: 'S' } }] } }),
      values: {
        get: async () => ({ data: { values: [['Name', 'Stock', 'Active', 'Note']] } }),
        append: async ({ requestBody }: any) => {
          written.push(...requestBody.values);
          return { data: { updates: { updatedRange: 'S!A2:D3', updatedRows: 2 } } };
        },
        batchUpdate: async ({ requestBody }: any) => {
          written.push(...requestBody.data.map(({ range, values }: any) => [range, values[0][0]]));
          return { data: {} };
        },
      },
    },
  } as any);
});

const context = { conn_opts: { token: 'made-up' }, opts: { sheet_id: '7' } } as any;
const rows = [
  ['a', 0, false, ''],
  ['b', 5, true, 'x'],
];

it('creating records', async () => {
  const records = { Name: ['a', 'b'], Stock: [0, 5], Active: [false, true], Note: [undefined, 'x'] };
  await createGoogleSheetsRecords(context, records as any, { table: 'T' } as any);
  expect(written).toEqual(rows);
});

it('adding rows', async () => {
  const opts = {
    spreadsheet_id: 'f',
    sheet_id: '7',
    rows: [
      { Name: 'a', Stock: 0, Active: false },
      { Name: 'b', Stock: 5, Active: true, Note: 'x' },
    ],
  };
  await (AddGoogleSheetsSpreadsheetRows as any).api_function(opts, {}, { ...context, opts });
  expect(written).toEqual(rows);
});

it('updating records', async () => {
  const where = { exp: 'row-ids', args: [{ value: [2] }] };
  await updateGoogleSheetsRecords(context, { Stock: 0, Active: false } as any, where as any, { table: 'T' } as any);
  expect(written).toEqual([
    ["'S'!B2", 0],
    ["'S'!C2", false],
  ]);
});
