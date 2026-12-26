// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import http, { Server } from 'node:http';
import https from 'node:https';
import { AddressInfo } from 'node:net';
import {
  CreateAirtableRecord,
  DeleteAirtableRecord,
  GetAirtableRecord,
  ListAirtableRecords,
} from '../apps/airtable/actions';
import { createAirtableClient } from '../apps/airtable/helpers/constants';

// Every call of the client library ends: with the records of the service, or with an error if its answer has none. The
// service is a server on the loopback interface

const BROKEN_OFF = '(broken off)';

let server: Server;
let port: number;
let answers: [status: number, body: string][];
let requests: string[];

const realRequest = http.request;
const realFetch = global.fetch;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url!.split('?')[0]}`);
    req.resume();
    req.on('end', () => {
      const [status, body] = answers.length > 1 ? answers.shift()! : answers[0];
      res.writeHead(status, { 'Content-Type': 'application/json' });
      if (body === BROKEN_OFF) {
        // the start of the answer arrives, without a Content-Length, then the connection is closed
        res.write('{"id": "rec1", "records": [', () => req.socket.destroy());
      } else {
        res.end(body);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  requests = [];
  // the app sends what writes, and the client library what reads
  jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
    const { pathname, search } = new URL(String(input));
    return realFetch(`http://127.0.0.1:${port}${pathname}${search}`, init);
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

const run = (action: any, opts: Record<string, any> = {}): Promise<any> =>
  action.api_function({ base_id: 'b', table_id: 't', ...opts }, {}, { conn_opts: { token: 't' } });

const table = () => createAirtableClient('t').base('b').table('t');

const READ_ERROR = "The service answered, but the answer can't be read";
const WRITE_ERROR = /The service didn't confirm the request\. It may have been carried out/;

const RECORD = { id: 'rec1', createdTime: '2026-01-01T00:00:00.000Z', fields: { a: 'b' } };

const NO_RECORDS: [string, string][] = [
  ['a page', '<html>Please log in</html>'],
  ['nothing', ''],
  ['a broken answer', '{"records": ['],
  ['a chunked answer that breaks off', BROKEN_OFF],
  ['null', 'null'],
  ['an empty object', '{}'],
  ['an empty list', '[]'],
  ['a text', '"ok"'],
];
const NO_LIST: [string, string][] = [
  ['records that are no list', '{"records": {}}'],
  ['a record that is null', '{"records": [null]}'],
  ['one record', JSON.stringify(RECORD)],
];

describe('an answer with the status 200 that has no records', () => {
  it.each([...NO_RECORDS, ...NO_LIST])('list_records: %s', async (_name, body) => {
    answers = [[200, body]];
    await expect(run(ListAirtableRecords)).rejects.toThrow(`Failed to list records: ${READ_ERROR}`);
    expect(requests).toEqual(['GET /v0/b/t']);
  });

  it.each(NO_RECORDS)('get_record: %s', async (_name, body) => {
    answers = [[200, body]];
    await expect(run(GetAirtableRecord, { record_id: 'rec1' })).rejects.toThrow(READ_ERROR);
  });

  it.each(NO_RECORDS)('create_record: %s', async (_name, body) => {
    answers = [[200, body]];
    await expect(run(CreateAirtableRecord, { a: 'b' })).rejects.toThrow(WRITE_ERROR);
    // it is not sent again
    expect(requests).toEqual(['POST /v0/b/t/']);
  });

  it.each(NO_RECORDS)('delete_record: %s', async (_name, body) => {
    answers = [[200, body]];
    await expect(run(DeleteAirtableRecord, { record_id: 'rec1' })).rejects.toThrow(WRITE_ERROR);
    expect(requests).toEqual(['DELETE /v0/b/t/rec1']);
  });

  it('on the second page of a list', async () => {
    answers = [
      [200, JSON.stringify({ records: [RECORD], offset: 'next' })],
      [200, '<html>'],
    ];
    await expect(run(ListAirtableRecords)).rejects.toThrow(READ_ERROR);
    expect(requests).toHaveLength(2);
  });

  it('for a list that is requested with POST', async () => {
    answers = [[200, '<html>']];
    await expect(table().select({ method: 'post' }).all()).rejects.toThrow(READ_ERROR);
    expect(requests).toEqual(['POST /v0/b/t/listRecords']);
  });

  it('for several records at a time', async () => {
    answers = [[200, '{}']];
    await expect(table().create([{ fields: { a: 'b' } }])).rejects.toThrow(WRITE_ERROR);
    await expect(table().update([{ id: 'rec1', fields: { a: 'b' } }])).rejects.toThrow(WRITE_ERROR);
    await expect(table().destroy(['rec1'])).rejects.toThrow(WRITE_ERROR);
    expect(requests).toEqual(['POST /v0/b/t/', 'PATCH /v0/b/t/', 'DELETE /v0/b/t']);
  });
});

const NOT_CONFIRMED = /didn't confirm the request.*the answer is not the one to this request/;
const DELETED = { id: 'rec1', deleted: true };

describe('an answer that does not confirm what the request writes', () => {
  it.each([
    ['says that it is not deleted', { id: 'rec1', deleted: false }],
    ['does not say that it is deleted', { id: 'rec1' }],
    ['has a text in the place of true', { id: 'rec1', deleted: 'true' }],
    ['is about another record', { id: 'rec2', deleted: true }],
  ])('delete_record: the answer %s', async (_name, body) => {
    answers = [[200, JSON.stringify(body)]];
    await expect(run(DeleteAirtableRecord, { record_id: 'rec1' })).rejects.toThrow(NOT_CONFIRMED);
    expect(requests).toEqual(['DELETE /v0/b/t/rec1']);
  });

  it.each([
    ['no record', []],
    ['one of two', [DELETED]],
    ['one that is not deleted', [DELETED, { id: 'rec2', deleted: false }]],
    ['another record', [DELETED, { id: 'rec3', deleted: true }]],
  ])('several records to delete: the answer has %s', async (_name, records) => {
    answers = [[200, JSON.stringify({ records })]];
    await expect(table().destroy(['rec1', 'rec2'])).rejects.toThrow(NOT_CONFIRMED);
  });

  it('an update: another record', async () => {
    answers = [[200, JSON.stringify({ ...RECORD, id: 'rec2' })]];
    await expect(table().update('rec1', { a: 'b' })).rejects.toThrow(NOT_CONFIRMED);
    await expect(table().replace('rec1', { a: 'b' })).rejects.toThrow(NOT_CONFIRMED);
  });

  it.each([
    ['no record', []],
    ['one of two', [RECORD]],
    ['another record', [RECORD, { ...RECORD, id: 'rec3' }]],
  ])('several records to update: the answer has %s', async (_name, records) => {
    answers = [[200, JSON.stringify({ records })]];
    const update = ['rec1', 'rec2'].map((id) => ({ id, fields: { a: 'b' } }));
    await expect(table().update(update)).rejects.toThrow(NOT_CONFIRMED);
    await expect(table().replace(update)).rejects.toThrow(NOT_CONFIRMED);
  });

  it.each([
    ['no record', []],
    ['one of two', [RECORD]],
    ['three', [RECORD, { ...RECORD, id: 'rec2' }, { ...RECORD, id: 'rec3' }]],
  ])('two records to create: the answer has %s', async (_name, records) => {
    answers = [[200, JSON.stringify({ records })]];
    await expect(table().create([{ fields: {} }, { fields: {} }])).rejects.toThrow(NOT_CONFIRMED);
  });
});

describe('a table with the name "listRecords"', () => {
  const named = () => createAirtableClient('t').base('b').table('listRecords');

  it('what was not confirmed is no list that cannot be read', async () => {
    answers = [[200, '{}']];
    await expect(named().destroy(['rec1'])).rejects.toThrow(WRITE_ERROR);
    await expect(named().destroy('rec1')).rejects.toThrow(WRITE_ERROR);
    await expect(named().create({ a: 'b' })).rejects.toThrow(WRITE_ERROR);
    await expect(named().create([{ fields: { a: 'b' } }])).rejects.toThrow(WRITE_ERROR);
    await expect(named().select().all()).rejects.toThrow(READ_ERROR);
    await expect(named().select({ method: 'post' }).all()).rejects.toThrow(READ_ERROR);
    expect(requests).toEqual([
      'DELETE /v0/b/listRecords',
      'DELETE /v0/b/listRecords/rec1',
      'POST /v0/b/listRecords/',
      'POST /v0/b/listRecords/',
      'GET /v0/b/listRecords',
      'POST /v0/b/listRecords/listRecords',
    ]);
  });

  it('its records are read and written', async () => {
    answers = [[200, JSON.stringify(RECORD)]];
    expect(await run(CreateAirtableRecord, { table_id: 'listRecords', a: 'b' })).toMatchObject({
      id: 'rec1',
    });
    answers = [[200, JSON.stringify({ records: [{ ...RECORD, deleted: true }] })]];
    const records = await Promise.all([
      named().create([{ fields: { a: 'b' } }]),
      named().destroy(['rec1']),
      named().select().all(),
      named().select({ method: 'post' }).all(),
    ]);
    expect(records.map((list) => list.map(({ id }) => id))).toEqual(Array(4).fill(['rec1']));
  });
});

describe('an answer of the service is given as it is', () => {
  it('a list with two pages', async () => {
    answers = [
      [200, JSON.stringify({ records: [RECORD], offset: 'next' })],
      [200, JSON.stringify({ records: [{ ...RECORD, id: 'rec2' }] })],
    ];
    const records = await run(ListAirtableRecords);
    expect(records.map(({ id, fields }: any) => [id, fields])).toEqual([
      ['rec1', { a: 'b' }],
      ['rec2', { a: 'b' }],
    ]);
  });

  it('a list with no records', async () => {
    answers = [[200, '{"records": []}']];
    expect(await run(ListAirtableRecords)).toEqual([]);
  });

  it('a list that is requested with POST', async () => {
    answers = [[200, JSON.stringify({ records: [RECORD] })]];
    const records = await table().select({ method: 'post' }).all();
    expect(records.map(({ id }) => id)).toEqual(['rec1']);
  });

  it('one record', async () => {
    answers = [[200, JSON.stringify(RECORD)]];
    expect(await run(GetAirtableRecord, { record_id: 'rec1' })).toMatchObject({
      id: 'rec1',
      fields: { a: 'b' },
    });
    expect(await run(CreateAirtableRecord, { a: 'b' })).toMatchObject({ id: 'rec1' });
  });

  it('a deleted record', async () => {
    answers = [[200, '{"id": "rec1", "deleted": true}']];
    expect(await run(DeleteAirtableRecord, { record_id: 'rec1' })).toEqual({
      success: true,
      id: 'rec1',
    });
  });

  it('several records at a time', async () => {
    // the order of the answer is not documented
    answers = [[200, JSON.stringify({ records: [{ ...RECORD, id: 'rec2' }, RECORD] })]];
    const ids = (records: readonly { id: string }[]) => records.map(({ id }) => id);
    expect(ids(await table().create([{ fields: {} }, { fields: {} }]))).toEqual(['rec2', 'rec1']);
    const update = ['rec1', 'rec2'].map((id) => ({ id, fields: { a: 'b' } }));
    expect(ids(await table().update(update))).toEqual(['rec2', 'rec1']);
    answers = [[200, JSON.stringify({ records: [{ ...DELETED, id: 'rec2' }, DELETED] })]];
    expect(ids(await table().destroy(['rec1', 'rec2']))).toEqual(['rec2', 'rec1']);
  });

  it('one record that is updated', async () => {
    answers = [[200, JSON.stringify(RECORD)]];
    expect((await table().update('rec1', { a: 'b' })).id).toBe('rec1');
  });

  it('an update that can also create: records without an ID are sent', async () => {
    answers = [
      [200, JSON.stringify({ records: [RECORD], createdRecords: ['rec1'], updatedRecords: [] })],
    ];
    const upsert: any = { performUpsert: { fieldsToMergeOn: ['a'] } };
    const records: any = await table().update([{ fields: { a: 'b' } }] as any, upsert);
    expect(records.map(({ id }: any) => id)).toEqual(['rec1']);
  });

  it.each([
    [401, '{"error": {"type": "AUTHENTICATION_REQUIRED"}}', 'You should provide valid api key'],
    [422, '{"error": {"type": "X", "message": "Unknown field"}}', 'Unknown field'],
  ])('a refusal with the status %d', async (status, body, text) => {
    answers = [[status, body]];
    await expect(run(CreateAirtableRecord, { a: 'b' })).rejects.toThrow(text);
    await expect(run(ListAirtableRecords)).rejects.toThrow(text);
  });

  it('the status 500: what was written is not confirmed, a list is refused', async () => {
    answers = [[500, '<html>']];
    await expect(run(CreateAirtableRecord, { a: 'b' })).rejects.toThrow(WRITE_ERROR);
    expect(requests).toEqual(['POST /v0/b/t/']);
    await expect(run(ListAirtableRecords)).rejects.toThrow(
      'Try again. If the problem persists, contact support.'
    );
  });
});
