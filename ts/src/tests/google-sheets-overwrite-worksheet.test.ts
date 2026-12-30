// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import createWorksheet from '../apps/google-sheets/actions/create-worksheet.action';
import * as sheetsClient from '../apps/google-sheets/helpers/constants';

const context = { conn_name: 'test', conn_opts: { token: 'fixture' } } as any;

type TSheet = { sheetId: number; title: string };

/** A fake spreadsheet; as the service does, it applies all parts of an update in their order, or none of them */
const createFakeClient = (refuseNewSheet: boolean, newId: number | null, firstId: number) => {
  let sheets: TSheet[] = [
    { sheetId: firstId, title: 'First' },
    { sheetId: 7, title: 'Report' },
  ];
  const updates: string[][] = [];
  return {
    updates,
    titles: () => sheets.map(({ sheetId, title }) => `${sheetId} ${title}`),
    client: {
      spreadsheets: {
        get: async () => ({ data: { sheets: sheets.map((properties) => ({ properties })) } }),
        batchUpdate: async ({ requestBody }: any) => {
          updates.push(requestBody.requests.map((request: any) => Object.keys(request)[0]));
          let next = [...sheets];
          const replies = requestBody.requests.map((request: any) => {
            if (request.deleteSheet) {
              next = next.filter(({ sheetId }) => sheetId !== request.deleteSheet.sheetId);
            }
            if (!request.addSheet) {
              return {};
            }
            const { title } = request.addSheet.properties;
            if (refuseNewSheet || next.some((sheet) => sheet.title === title)) {
              throw new Error('Invalid requests: addSheet');
            }
            const properties = { sheetId: newId as number, title };
            next.push(properties);
            return { addSheet: { properties } };
          });
          sheets = next;
          return { data: { replies } };
        },
      },
    },
  };
};

describe('Creating a worksheet in Google Sheets', () => {
  const start = (refuseNewSheet = false, newId: number | null = 8, firstId = 0) => {
    const fake = createFakeClient(refuseNewSheet, newId, firstId);
    jest.spyOn(sheetsClient, 'createGoogleSheetsClient').mockReturnValue(fake.client as any);
    return fake;
  };
  const create = (options: Record<string, any>) =>
    (createWorksheet as any).api_function({ spreadsheet_id: 'file', ...options }, {}, context);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the old worksheet if the new one that replaces it cannot be added', async () => {
    const fake = start(true);
    await expect(create({ title: 'Report', overwrite_existing: true })).rejects.toThrow('addSheet');
    expect(fake.titles()).toEqual(['0 First', '7 Report']);
  });

  it('replaces the old worksheet in one update', async () => {
    const fake = start();
    const result = await create({ title: 'Report', overwrite_existing: true });
    expect(result).toMatchObject({ success: true, sheet_id: '8', title: 'Report', overwritten: true });
    expect(fake.updates).toEqual([['deleteSheet', 'addSheet']]);
    expect(fake.titles()).toEqual(['0 First', '8 Report']);
  });

  it('takes the ID 0 of the new worksheet', async () => {
    const fake = start(false, 0, 5);
    const result = await create({ title: 'Report', overwrite_existing: true });
    expect(result).toMatchObject({ success: true, sheet_id: '0', title: 'Report', overwritten: true });
    expect(fake.titles()).toEqual(['5 First', '0 Report']);
  });

  it('reports an answer without the ID of the new worksheet', async () => {
    start(false, null);
    await expect(create({ title: 'New' })).rejects.toThrow('Failed to get new sheet ID');
  });

  it('refuses a title that exists without the option, and changes nothing', async () => {
    const fake = start();
    await expect(create({ title: 'Report' })).rejects.toThrow('already exists');
    expect(fake.updates).toEqual([]);
  });

  it.each([true, false])('adds a worksheet with a new title, with the option %p', async (overwrite_existing) => {
    const fake = start();
    const result = await create({ title: 'New', overwrite_existing });
    expect(result).toMatchObject({ success: true, sheet_id: '8', overwritten: false });
    expect(fake.updates).toEqual([['addSheet']]);
    expect(fake.titles()).toEqual(['0 First', '7 Report', '8 New']);
  });
});
