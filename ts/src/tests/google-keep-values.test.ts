// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http, { Server } from 'node:http';
import https from 'node:https';
import { AddressInfo } from 'node:net';

// The updates of the Google apps change only the values that are given, as a server on the loopback interface gets
// them: a request that leaves a value out clears or resets it, if the service replaces what it gets as a whole

type TRequest = {
  method: string;
  path: string;
  query: URLSearchParams;
  text: string;
  body?: any;
};

const SOON = '2999-01-01T00:00:00Z';
const PAST = '2020-01-01T00:00:00Z';

const SNIPPET = {
  title: 'Old title',
  description: 'Old description',
  tags: ['a', 'b'],
  categoryId: '22',
  defaultLanguage: 'cs',
  defaultAudioLanguage: 'en',
};
const STATUS = {
  privacyStatus: 'unlisted',
  license: 'creativeCommon',
  embeddable: false,
  publicStatsViewable: false,
  selfDeclaredMadeForKids: true,
};
// what the service returns beside the values that can be set
const READ_ONLY_SNIPPET = {
  publishedAt: PAST,
  channelId: 'c',
  channelTitle: 'C',
  thumbnails: { default: { url: 'u' } },
  localized: { title: 'Old title', description: 'Old description' },
  liveBroadcastContent: 'none',
};
const READ_ONLY_STATUS = { uploadStatus: 'processed', madeForKids: true };

let server: Server;
let port: number;
let requests: TRequest[];
let video: any;
let readStatus: number;

const realFetch = global.fetch;
const realRequest = http.request;

const answer = ({ method, path }: TRequest): any => {
  if (path === '/youtube/v3/videos' && method === 'GET') {
    return { items: video ? [video] : [] };
  }
  if (path.startsWith('/v4/spreadsheets')) {
    return {
      sheets: [
        { properties: { sheetId: 7, title: 'S', gridProperties: { rowCount: 9, columnCount: 2 } } },
      ],
      replies: [],
    };
  }
  return { id: '1' };
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString();
      const request: TRequest = {
        method: req.method!,
        path: url.pathname,
        query: url.searchParams,
        text,
        ...(/json/.test(req.headers['content-type'] ?? '') && { body: JSON.parse(text) }),
      };
      requests.push(request);
      res.statusCode = req.method === 'GET' ? readStatus : 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify(
          res.statusCode === 200 ? answer(request) : { error: { code: readStatus, message: 'no' } }
        )
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  requests = [];
  readStatus = 200;
  video = {
    id: 'v1',
    snippet: { ...READ_ONLY_SNIPPET, ...SNIPPET },
    status: { ...READ_ONLY_STATUS, ...STATUS },
  };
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

const run = async (app: string, action: string, opts: Record<string, any>) => {
  const { default: createApp } = await import(`../apps/${app}`);
  const found = createApp('en').actions.find((entry: any) => entry.action === action);
  // Google's client takes fetch() from a window, if there is one; it cannot load its own in Jest
  (globalThis as any).window = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };
  try {
    return await found.api_function(opts, {}, { conn_opts: { token: 't' } });
  } finally {
    delete (globalThis as any).window;
  }
};

const methods = () => requests.map(({ method }) => method);

describe('YouTube: update video details', () => {
  const update = async (opts: Record<string, any>) => {
    await run('youtube', 'update_video_details', { video: 'v1', ...opts });
    expect(methods()).toEqual(['GET', 'PUT']);
    // only the parts that are written are read
    expect(requests[0].query.getAll('part')).toEqual(requests[1].query.getAll('part'));
    return { parts: requests[1].query.getAll('part'), body: requests[1].body };
  };

  it.each([
    ['title', { title: 'New' }, { title: 'New' }],
    ['description', { description: 'New' }, { description: 'New' }],
    ['an empty description', { description: '' }, { description: '' }],
    ['tags', { tags: ['c'] }, { tags: ['c'] }],
    ['category', { category: ' 10 ' }, { categoryId: '10' }],
  ])('%s alone keeps the other values of the snippet', async (_name, opts, changed) => {
    expect(await update(opts)).toEqual({
      parts: ['snippet'],
      body: { id: 'v1', snippet: { ...SNIPPET, ...changed } },
    });
  });

  it.each([
    ['privacy', { privacy: 'public' }, { privacyStatus: 'public' }],
    ['forKids: false', { forKids: false }, { selfDeclaredMadeForKids: false }],
    ['forKids: true', { forKids: true }, { selfDeclaredMadeForKids: true }],
  ])('%s alone keeps the other values of the status', async (_name, opts, changed) => {
    expect(await update(opts)).toEqual({
      parts: ['status'],
      body: { id: 'v1', status: { ...STATUS, ...changed } },
    });
  });

  it('sends both parts if values of both are given', async () => {
    expect(await update({ title: 'New', privacy: 'private' })).toEqual({
      parts: ['snippet', 'status'],
      body: {
        id: 'v1',
        snippet: { ...SNIPPET, title: 'New' },
        status: { ...STATUS, privacyStatus: 'private' },
      },
    });
  });

  it('takes an empty list of tags as not given', async () => {
    expect((await update({ title: 'New', tags: [] })).body.snippet.tags).toEqual(['a', 'b']);
  });

  it('sends no value that the video does not have', async () => {
    video.snippet = { title: 'T', categoryId: '1' };
    video.status = { privacyStatus: 'public' };
    expect((await update({ description: 'D', forKids: true })).body).toEqual({
      id: 'v1',
      snippet: { title: 'T', categoryId: '1', description: 'D' },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: true },
    });
  });

  describe('the time of a scheduled publication', () => {
    it.each([
      ['is kept with the privacy status', SOON, { forKids: false }, SOON],
      ['is kept if the video stays private', SOON, { privacy: 'private' }, SOON],
      ['is left out if the video is no longer private', SOON, { privacy: 'unlisted' }, undefined],
      // the service publishes a video at once if this time has passed
      ['is left out if it has passed', PAST, { forKids: false }, undefined],
    ])('%s', async (_name, publishAt, opts, expected) => {
      video.status = { ...video.status, privacyStatus: 'private', publishAt };
      const { status } = (await update(opts)).body;
      expect(status.publishAt).toBe(expected);
      expect(status.privacyStatus).toBe((opts as any).privacy ?? 'private');
    });
  });

  it.each([[{ title: 'New' }], [{ privacy: 'private' }], [{ forKids: true }]])(
    'changes nothing for a video that is not found: %j',
    async (opts) => {
      video = undefined;
      await expect(
        run('youtube', 'update_video_details', { video: 'v1', ...opts })
      ).rejects.toThrow('Video with ID v1 not found');
      expect(methods()).toEqual(['GET']);
    }
  );

  it('changes nothing if the current values cannot be read', async () => {
    readStatus = 403;
    await expect(
      run('youtube', 'update_video_details', { video: 'v1', privacy: 'private' })
    ).rejects.toThrow(/^Failed to Update Video Details: /);
    expect(methods()).toEqual(['GET']);
  });

  it.each([[{}], [{ tags: [] }], [{ title: null, privacy: undefined }]])(
    'sends nothing without a value to change: %j',
    async (opts) => {
      await expect(
        run('youtube', 'update_video_details', { video: 'v1', ...opts })
      ).rejects.toThrow('Nothing to update');
      expect(requests).toEqual([]);
    }
  );

  it.each(['x', '', '1x'])('sends nothing for the category %j', async (category) => {
    await expect(run('youtube', 'update_video_details', { video: 'v1', category })).rejects.toThrow(
      'Invalid category'
    );
    expect(requests).toEqual([]);
  });
});

describe('YouTube: upload video', () => {
  it.each([
    ['not set', {}, {}],
    ['true', { forKids: true }, { selfDeclaredMadeForKids: true }],
    ['false', { forKids: false }, { selfDeclaredMadeForKids: false }],
  ])('sends the declaration for kids only if it is set: %s', async (_name, opts, declared) => {
    await run('youtube', 'upload_video', {
      title: 'T',
      category: '1',
      privacy: 'private',
      video: { name: 'v.mp4', mime_type: 'video/mp4', content: 'c29tZSBieXRlcw==' },
      ...opts,
    });
    expect(methods()).toEqual(['POST']);
    // the first part of the multipart body
    const [, json] = /\r\n\r\n(\{.*?\})\r\n--/s.exec(requests[0].text)!;
    expect(JSON.parse(json).status).toEqual({ privacyStatus: 'private', ...declared });
  });
});

// Qore fills in the default value of an option that is not given, and the action gets it as if it were given
describe('the options of the updates declare no default value', () => {
  it.each([
    ['youtube', 'update_video_details'],
    ['google-tasks', 'update_task'],
    ['google-sheets', 'format_spreadsheet_rows'],
  ])('%s: %s', async (app, action) => {
    const { default: createApp } = await import(`../apps/${app}`);
    const { options } = createApp('en').actions.find((entry: any) => entry.action === action);
    expect(Object.keys(options).length).toBeGreaterThan(0);
    expect(
      Object.keys(options).filter(
        (name) => 'default_value' in options[name] || 'get_default_value' in options[name]
      )
    ).toEqual([]);
  });
});

describe('Google Tasks: update task', () => {
  it.each([
    ['title', { title: 'New' }, { title: 'New' }],
    ['notes', { notes: 'New' }, { notes: 'New' }],
    ['the status "completed"', { status: 'completed' }, { status: 'completed' }],
    [
      'the status "needsAction"',
      { status: 'needsAction' },
      { status: 'needsAction', completed: null },
    ],
  ])('%s alone is sent as a patch, which keeps the other values', async (_name, opts, changed) => {
    await run('google-tasks', 'update_task', { taskList: 'l', task: 't', ...opts });
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'PATCH /tasks/v1/lists/l/tasks/t',
    ]);
    expect(requests[0].body).toEqual({ id: 't', ...changed });
  });
});

describe('Google Sheets: format spreadsheet rows', () => {
  it.each([
    [{ bold: true }, 'userEnteredFormat.textFormat.bold'],
    [{ font_size: 12 }, 'userEnteredFormat.textFormat.fontSize'],
    [{ font_size: 12, wrap_text: null }, 'userEnteredFormat.textFormat.fontSize'],
    [{ wrap_text: false }, 'userEnteredFormat.wrapStrategy'],
    [
      { wrap_text: true, italic: true, underline: true },
      'userEnteredFormat.wrapStrategy,userEnteredFormat.textFormat.italic,userEnteredFormat.textFormat.underline',
    ],
    [{ horizontal_alignment: 'CENTER' }, 'userEnteredFormat.horizontalAlignment'],
  ])('%j names only the values that are given', async (opts, fields) => {
    await run('google-sheets', 'format_spreadsheet_rows', {
      spreadsheet_id: 'f',
      sheet_id: '7',
      rows: [2],
      ...opts,
    });
    const [{ repeatCell }] = requests[requests.length - 1].body.requests;
    expect(repeatCell.fields).toBe(fields);
  });
});
