// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http, { Server } from 'node:http';
import https from 'node:https';
import { AddressInfo } from 'node:net';
import { extractRowIds } from '../apps/google-sheets/helpers/record-based/constants';
import { checkPathId } from '../global/helpers/path-id';

// The requests of the Google apps that delete, clear or replace by an ID or a row number, as a server on the loopback
// interface gets them: what is no ID and no row number is refused before any request

let server: Server;
let port: number;
let requests: string[];

const answer = (target: string): any => {
  if (/^\/v4\/spreadsheets/.test(target)) {
    return { sheets: [{ properties: { sheetId: 7, title: 'S' } }], values: [['a']], replies: [] };
  }
  if (/^\/youtube\/v3\/videos/.test(target)) {
    const found = new URL(target, 'http://x').searchParams.get('id') === 'v1';
    return { items: found ? [{ id: 'v1', snippet: { categoryId: '1', title: 'T' } }] : [] };
  }
  return { id: '1' };
};

const realFetch = global.fetch;
const realRequest = http.request;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    req.resume();
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(answer(req.url!)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  requests = [];
  // every request goes to the server above, whichever client makes it
  jest.spyOn(global, 'fetch').mockImplementation((input: any, init?: any) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const { agent, dispatcher, ...rest } = init ?? {};
    return realFetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
      method: input.method,
      ...rest,
    });
  });
  jest.spyOn(https, 'request').mockImplementation(((options: any, callback: any) =>
    realRequest(
      {
        method: options.method,
        path: options.path,
        headers: Object.fromEntries(
          Object.entries(options.headers ?? {}).filter(([name]) => name.toLowerCase() !== 'host')
        ) as any,
        host: '127.0.0.1',
        port,
      },
      callback
    )) as any);
});
afterEach(() => jest.restoreAllMocks());

const conn = {
  token: 't',
};

const run = async (app: string, action: string, opts: Record<string, any>) => {
  const { default: createApp } = await import(`../apps/${app}`);
  const found = createApp('en').actions.find((entry: any) => entry.action === action);
  if (!found) {
    throw new Error(`the app ${app} has no action ${action}`);
  }
  // Google's client takes fetch() from a window, if there is one; it cannot load its own in Jest
  (globalThis as any).window = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };
  try {
    return await found.api_function(opts, {}, { conn_opts: conn });
  } finally {
    delete (globalThis as any).window;
  }
};

const last = () => requests[requests.length - 1];

// an ID, and what it is in the address: the client library encodes it
const LITERAL_IDS: [string, string][] = [
  ['abc-1', 'abc-1'],
  ['a/b', 'a%2Fb'],
  ['a%2Fb', 'a%252Fb'],
  ['a?', 'a%3F'],
  ['a#', 'a%23'],
];
const REFUSED = ['', '   ', '\n', '.', '..', ' .. '];

type TRow = [
  app: string,
  action: string,
  opts: (id: any) => Record<string, any>,
  target: (id: string) => string,
];

const row = (
  app: string,
  action: string,
  opts: (id: any) => Record<string, any>,
  target: (id: string) => string
): TRow => [app, action, opts, target];

// every action of the Google apps that deletes or replaces by an ID in the address; the client library encodes the ID
const TASK_ROWS: TRow[] = [
  row(
    'google-tasks',
    'delete_task_list',
    (id) => ({ id }),
    (id) => `DELETE /tasks/v1/users/@me/lists/${id}`
  ),
  row(
    'google-tasks',
    'delete_task',
    (id) => ({ taskList: 'l', task: id }),
    (id) => `DELETE /tasks/v1/lists/l/tasks/${id}`
  ),
  row(
    'google-tasks',
    'clear_completed_tasks',
    (id) => ({ taskList: id }),
    (id) => `POST /tasks/v1/lists/${id}/clear`
  ),
  row(
    'google-tasks',
    'delete_task',
    (id) => ({ taskList: id, task: 't' }),
    (id) => `DELETE /tasks/v1/lists/${id}/tasks/t`
  ),
  row(
    'google-tasks',
    'update_task',
    (id) => ({ taskList: 'l', task: id, title: 'x' }),
    (id) => `PATCH /tasks/v1/lists/l/tasks/${id}`
  ),
  row(
    'google-tasks',
    'update_task',
    (id) => ({ taskList: id, task: 't', title: 'x' }),
    (id) => `PATCH /tasks/v1/lists/${id}/tasks/t`
  ),
  row(
    'google-tasks',
    'update_task_list',
    (id) => ({ id, title: 'x' }),
    (id) => `PUT /tasks/v1/users/@me/lists/${id}`
  ),
];

describe('checkPathId()', () => {
  it.each([
    ['a/b', 'a/b'],
    [' a ', ' a '],
    [5, '5'],
    [0, '0'],
    [10n, '10'],
  ])('returns the ID as text: %s', (id, expected) => expect(checkPathId(id, 'id')).toBe(expected));

  it.each([...REFUSED, undefined, null, {}, [], ['a'], true, NaN, Infinity])('refuses %j', (id) => {
    class OwnError extends Error {}
    expect(() => checkPathId(id, 'the_id', OwnError)).toThrow(OwnError);
    expect(() => checkPathId(id, 'the_id', OwnError)).toThrow(/"the_id"/);
  });
});

describe.each(TASK_ROWS)('%s %s', (app, action, opts, target) => {
  it(`${target('<id>')}: the ID is one name`, async () => {
    const got: Record<string, string> = {};
    for (const [id] of LITERAL_IDS) {
      requests = [];
      await run(app, action, opts(id));
      got[id] = last();
    }
    expect(got).toEqual(Object.fromEntries(LITERAL_IDS.map(([id, name]) => [id, target(name)])));
  });

  it.each(REFUSED)(`${target('<id>')}: refuses %j before any request`, async (id) => {
    await expect(run(app, action, opts(id))).rejects.toThrow(/needs an ID|Missing required/);
    expect(requests).toEqual([]);
  });
});

describe('Google Sheets: the rows and the sheet', () => {
  const sheet = { spreadsheet_id: 'D', sheet_id: '7' };
  const changes = () => requests.filter((request) => request.startsWith('POST'));

  it('delete_row has no default for the row', async () => {
    const { default: createApp } = await import('../apps/google-sheets');
    const found: any = createApp('en').actions.find((entry: any) => entry.action === 'delete_row');
    expect(found.options.row_index).toMatchObject({ type: 'integer', required: true });
    expect(found.options.row_index).not.toHaveProperty('default_value');
  });

  it.each([undefined, null, '', 'abc', '5', {}, 0, -1, 1.5, NaN])(
    'refuses the row %j',
    async (row) => {
      await expect(
        run('google-sheets', 'delete_row', { ...sheet, row_index: row })
      ).rejects.toThrow(/row/);
      for (const action of ['clear_spreadsheet_rows', 'format_spreadsheet_rows']) {
        await expect(
          run('google-sheets', action, { ...sheet, rows: [5, row], bold: true })
        ).rejects.toThrow(/A row number/);
      }
      await expect(
        run('google-sheets', 'update_spreadsheet_rows', {
          ...sheet,
          rows: [
            { row_index: 5, a: 'x' },
            { row_index: row, a: 'x' },
          ],
        })
      ).rejects.toThrow(/row/i);
      expect(() => extractRowIds({ exp: 'row-ids', args: [{ value: [5, row] }] } as any)).toThrow(
        /A row number/
      );
      expect(requests).toEqual([]);
    }
  );

  it('refuses an empty list of rows', async () => {
    for (const action of [
      'clear_spreadsheet_rows',
      'format_spreadsheet_rows',
      'update_spreadsheet_rows',
    ]) {
      await expect(
        run('google-sheets', action, { ...sheet, rows: [], bold: true })
      ).rejects.toThrow(/At least one row/);
    }
    expect(() => extractRowIds({ exp: 'row-ids', args: [{ value: [] }] } as any)).toThrow(
      /at least one valid row number/
    );
    expect(requests).toEqual([]);
  });

  it('gives the rows of a record operation once and in order', () => {
    expect(extractRowIds({ exp: 'row-ids', args: [{ value: [5, 2, 5] }] } as any)).toEqual([2, 5]);
  });

  it.each(['abc', '   ', '7abc', '8'])('changes nothing for the sheet %j', async (sheet_id) => {
    const opts = { ...sheet, sheet_id, row_index: 5, rows: [5], bold: true };
    for (const action of ['delete_row', 'clear_spreadsheet_rows', 'format_spreadsheet_rows']) {
      await expect(run('google-sheets', action, opts)).rejects.toThrow(/sheet with ID/i);
    }
    expect(requests.length).toBe(3);
    expect(changes()).toEqual([]);
  });

  it('changes the row that is given', async () => {
    const opts = { ...sheet, row_index: 5, rows: [1, 5], bold: true };
    await expect(run('google-sheets', 'delete_row', opts)).resolves.toMatchObject({
      success: true,
      sheet_title: 'S',
      deleted_row_index: 5,
    });
    await run('google-sheets', 'clear_spreadsheet_rows', opts);
    await run('google-sheets', 'format_spreadsheet_rows', opts);
    expect(changes().length).toBe(3);
  });
});

describe('Google Sheets: the ID of the spreadsheet', () => {
  it.each(REFUSED)('refuses %j before any request', async (spreadsheet_id) => {
    const opts = { spreadsheet_id, sheet_id: '7', row_index: 5, bold: true, title: 'S' };
    for (const [action, rows] of [
      ['delete_row', undefined],
      ['clear_spreadsheet_rows', [5]],
      ['format_spreadsheet_rows', [5]],
      ['update_spreadsheet_rows', [{ row_index: 5, a: 'x' }]],
      ['create_worksheet', undefined],
    ] as [string, unknown][]) {
      await expect(
        run('google-sheets', action, { ...opts, rows, overwrite_existing: true })
      ).rejects.toThrow(/needs an ID|Missing required/);
    }
    expect(requests).toEqual([]);
  });
});

describe('YouTube: the video that is updated', () => {
  const update = (video: string) =>
    run('youtube', 'update_video_details', { video, category: '1', privacy: 'private' });

  it.each(REFUSED)('refuses %j before any request', async (video) => {
    await expect(update(video)).rejects.toThrow(/needs an ID|Missing required/);
    expect(requests).toEqual([]);
  });

  it('changes nothing for a video that is not found', async () => {
    await expect(update('v2')).rejects.toThrow(/Video with ID v2 not found/);
    expect(requests.length).toBe(1);
    expect(requests[0]).toMatch(/^GET /);
  });

  it('updates a video that is found', async () => {
    await update('v1');
    expect(requests.map((request) => request.split(' ')[0])).toEqual(['GET', 'PUT']);
  });
});

describe('Google Contacts: the names of the group and the contact', () => {
  const add = (group_resource_name: string, contact_resource_name: string) =>
    run('google-contacts', 'add_contact_to_group', { group_resource_name, contact_resource_name });

  it.each([
    ...REFUSED,
    'c1',
    'people/',
    'people/..',
    'people/c1/x',
    'people/c1?x',
    'people/c1#',
    'people/ ',
    'contactGroups',
  ])('refuses %j before any request', async (name) => {
    await expect(add(name, 'people/c1')).rejects.toThrow(/resource name|Missing required/);
    await expect(add('contactGroups/g1', name)).rejects.toThrow(/resource name|Missing required/);
    expect(requests).toEqual([]);
  });

  it('adds the contact to the group', async () => {
    await add('contactGroups/myContacts', 'people/c-1_2');
    expect(requests[0]).toBe('POST /v1/contactGroups/myContacts/members:modify');
    expect(requests.length).toBe(3);
  });
});

describe('Google Docs: the document that gets more text', () => {
  it.each(REFUSED)('refuses %j before any request', async (document_id) => {
    await expect(
      run('google-docs', 'append_text_to_document', { document_id, text: 'x' })
    ).rejects.toThrow(/needs an ID|Missing required/);
    expect(requests).toEqual([]);
  });
});
