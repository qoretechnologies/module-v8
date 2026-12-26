// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import addSpreadsheetRows from '../apps/google-sheets/actions/add-spreadsheet-rows.action';
import updateSpreadsheetRows from '../apps/google-sheets/actions/update-spreadsheet-rows.action';
import * as sheetsClient from '../apps/google-sheets/helpers/constants';
import * as tables from '../apps/google-sheets/helpers/record-based/constants';
import { createGoogleSheetsRecords } from '../apps/google-sheets/helpers/record-based/create-records';

const context = { conn_name: 'test', conn_opts: { token: 'fixture' } } as any;
const sheet = { spreadsheet_id: 'file', sheet_id: '7' };

/** A fake spreadsheet with one sheet, "Second", with the columns Name and Colour; records what is written */
const createFakeClient = () => {
  const writes: string[] = [];
  const values = [
    ['Name', 'Colour'],
    ['m', 'red'],
  ];
  const write =
    (name: string) =>
    async ({ requestBody }: any) => {
      writes.push(`${name} ${JSON.stringify(requestBody.values ?? requestBody.data ?? requestBody.requests)}`);
      return { data: {} };
    };
  return {
    writes,
    client: {
      spreadsheets: {
        get: async () => ({ data: { sheets: [{ properties: { sheetId: 7, title: 'Second' } }] } }),
        batchUpdate: write('insert'),
        values: {
          get: async ({ range }: any) => ({ data: { values: range.endsWith('!1:1') ? [values[0]] : values } }),
          append: write('append'),
          update: write('update'),
          batchUpdate: write('cells'),
        },
      },
    },
  };
};

type TRow = Record<string, any>;

/** Every way to write rows; the row number of an update is not a column */
const ways: [string, (rows: TRow[]) => Promise<any>][] = [
  [
    'a record of the table',
    (rows) => {
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
      const records = Object.fromEntries(columns.map((column) => [column, rows.map((row) => row[column])]));
      return createGoogleSheetsRecords(context, records, { table: 'Sheet', sheet_id: '7' } as any);
    },
  ],
  ['add rows', (rows) => (addSpreadsheetRows as any).api_function({ ...sheet, rows }, {}, context)],
  [
    'add rows at the start',
    (rows) => (addSpreadsheetRows as any).api_function({ ...sheet, rows, insert_at_start: true }, {}, context),
  ],
  [
    'update rows',
    (rows) =>
      (updateSpreadsheetRows as any).api_function(
        { ...sheet, rows: rows.map((row) => ({ row_index: 2, ...row })) },
        {},
        context
      ),
  ],
];

describe('A value for a column that the sheet does not have', () => {
  let writes: string[];

  beforeEach(() => {
    const fake = createFakeClient();
    writes = fake.writes;
    jest.spyOn(sheetsClient, 'createGoogleSheetsClient').mockReturnValue(fake.client as any);
    jest.spyOn(tables, 'getGoogleSheetsTableIdByName').mockResolvedValue('file');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(ways)('%s: is refused, and nothing is written', async (_name, run) => {
    await expect(run([{ Name: 'b', Stock: '5' }])).rejects.toThrow(
      'The sheet "Second" has no column "Stock"; nothing was written. Available columns: Name, Colour'
    );
    expect(writes).toEqual([]);
  });

  it.each(ways)('%s: names every unknown column once, also of a later row', async (_name, run) => {
    await expect(
      run([{ Name: 'a' }, { Name: 'b', Stock: 0, name: false }, { Stock: '', Name: 'c' }])
    ).rejects.toThrow('has no column "Stock", "name";');
    expect(writes).toEqual([]);
  });

  it.each(ways)('%s: names inherited by every object are unknown columns too', async (_name, run) => {
    await expect(run([{ Name: 'b', constructor: 'x', toString: 'y' }])).rejects.toThrow(
      'has no column "constructor", "toString";'
    );
    expect(writes).toEqual([]);
  });

  it.each(ways)('%s: a key without a value is accepted', async (_name, run) => {
    await run([{ Name: 'b', Stock: undefined, Size: null }]);
    expect(writes[writes.length - 1]).toContain('"b"');
  });

  it.each(ways)('%s: the known columns are written', async (_name, run) => {
    await run([{ Colour: 'blue', Name: 'b' }]);
    expect(writes[writes.length - 1]).toMatch(/"b".*"blue"|"blue".*"b"/);
  });

  it('a record found with a search can be created again: its row number is not a column', async () => {
    await createGoogleSheetsRecords(context, { _rowId: [2], Name: ['m'], Colour: ['red'] }, {
      table: 'Sheet',
      sheet_id: '7',
    } as any);
    expect(writes).toEqual(['append [["m","red"]]']);
  });
});
