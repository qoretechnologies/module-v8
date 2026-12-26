// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import clearSpreadsheetRows from '../apps/google-sheets/actions/clear-spreadsheet-rows.action';
import copyWorksheet from '../apps/google-sheets/actions/copy-worksheet.action';
import * as sheetsClient from '../apps/google-sheets/helpers/constants';

const context = { conn_name: 'test', conn_opts: { token: 'fixture' } } as any;

/** The actions that change a sheet or copy it, called with the ID of the sheet */
const actions: [string, (sheet_id: string) => Promise<any>][] = [
  [
    'clear rows',
    (sheet_id) =>
      (clearSpreadsheetRows as any).api_function({ spreadsheet_id: 'file', sheet_id, rows: [2, 3] }, {}, context),
  ],
  [
    'copy a worksheet',
    (source_sheet_id) =>
      (copyWorksheet as any).api_function(
        { source_spreadsheet_id: 'file', source_sheet_id, destination_spreadsheet_id: 'other' },
        {},
        context
      ),
  ],
];

describe('The ID of the sheet in the requests of the Google Sheets actions', () => {
  let ids: any[];
  let copyId: number | undefined;

  beforeEach(() => {
    ids = [];
    copyId = 9;
    const titles = { 0: 'First', 7: 'Second', 9: 'Copy' };
    const sheets = Object.entries(titles).map(([id, title]) => ({ properties: { sheetId: Number(id), title } }));
    jest.spyOn(sheetsClient, 'createGoogleSheetsClient').mockReturnValue({
      spreadsheets: {
        get: async () => ({ data: { sheets } }),
        batchUpdate: async ({ requestBody }: any) => {
          ids.push(...requestBody.requests.map((request: any) => request.updateCells.range.sheetId));
          return { data: {} };
        },
        sheets: {
          copyTo: async ({ sheetId }: any) => {
            ids.push(sheetId);
            return { data: { sheetId: copyId } };
          },
        },
      },
    } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe.each(actions)('%s', (_name, run) => {
    it.each([7, 0])('uses the sheet %p', async (id) => {
      await expect(run(String(id))).resolves.toMatchObject({ success: true });
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.every((used) => used === id)).toBe(true);
    });

    it.each(['Second', ' ', '7a', '8'])('refuses the ID "%s" and sends no change', async (id) => {
      await expect(run(id)).rejects.toThrow(`Sheet with ID ${id} not found`);
      expect(ids).toEqual([]);
    });
  });

  const copy = actions[1][1];

  it('takes the ID 0 of the copy', async () => {
    copyId = 0;
    await expect(copy('7')).resolves.toMatchObject({ success: true });
  });

  it('reports an answer without the ID of the copy', async () => {
    copyId = undefined;
    await expect(copy('7')).rejects.toThrow('Failed to get new sheet ID');
  });
});
