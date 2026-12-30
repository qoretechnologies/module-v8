// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { readdirSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import * as ts from 'typescript';

import * as actions from '../apps/supabase/actions';
import { SupabaseError } from '../apps/supabase/constants';
import { getSupabaseTablePath } from '../apps/supabase/helpers/get-table-path';
import { createSupabaseRecords } from '../apps/supabase/helpers/record-based/create-records';
import { deleteSupabaseRecords } from '../apps/supabase/helpers/record-based/delete-records';
import { searchSupabaseRecords } from '../apps/supabase/helpers/record-based/search-records';
import { updateSupabaseRecords } from '../apps/supabase/helpers/record-based/update-records';
import { upsertSupabaseRecord } from '../apps/supabase/helpers/record-based/upsert-records';
import { NewSupabaseTableRow } from '../apps/supabase/triggers';

const APP = resolve(__dirname, '../apps/supabase');
const HOST = 'https://p1.supabase.co';
const REST = '/rest/v1/';
const conn_opts = { projectId: 'p1', token: 'invented' };
const context: any = { conn_opts };
const values = { name: 'b' };
const filter = { field: 'id', operator: 'eq', value: '2' };
const where: any = { exp: '==', args: [{ field: 'id' }, { value: 2 }] };

const act = (action: any, opts: Record<string, unknown>) => (tableName: any) =>
  action.api_function({ tableName, ...opts }, undefined, context);

/** every place of the app that names a table in a request */
const PLACES: Record<string, (tableName: any) => Promise<unknown>> = {
  'actions/create-row.action.ts': act(actions.CreateSupabaseRow, { values }),
  'actions/delete-rows.action.ts': act(actions.DeleteSupabaseRows, { filter }),
  'actions/list-rows.action.ts': act(actions.ListSupabaseRows, {}),
  'actions/upsert-row.action.ts': act(actions.UpsertSupabaseRow, { values }),
  'helpers/record-based/create-records.ts': async (table) =>
    createSupabaseRecords(context, { name: ['b'] } as any, { table } as any),
  'helpers/record-based/delete-records.ts': async (table) =>
    deleteSupabaseRecords(context, where, { table } as any),
  'helpers/record-based/search-records.ts': async (table) => {
    const get_records: any = await searchSupabaseRecords(context, where, {
      table,
      limit: 10,
    } as any);
    return get_records(context, 10);
  },
  'helpers/record-based/update-records.ts': async (table) =>
    updateSupabaseRecords(context, values as any, where, { table } as any),
  'helpers/record-based/upsert-records.ts': async (table) =>
    upsertSupabaseRecord(context, { name: ['b'] } as any, { table } as any),
  'triggers/new-row.trigger.ts': async (tableName) =>
    (NewSupabaseTableRow as any).get_example_event_data({ conn_opts, opts: { tableName } }),
};

const LOGIN = { apikey: 'invented', authorization: 'Bearer invented' };
/** the only request of each place for the table "my_rows-2", as the app sent it before the name was encoded */
const REQUESTS: Record<string, unknown> = {
  'actions/create-row.action.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?columns=%22name%22&select=*',
    method: 'POST',
    headers: {
      ...LOGIN,
      accept: 'application/vnd.pgrst.object+json',
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'return=representation',
    },
    body: '[{"name":"b"}]',
  },
  'actions/delete-rows.action.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?id=eq.2&select=*',
    method: 'DELETE',
    headers: {
      ...LOGIN,
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'return=representation',
    },
    body: null,
  },
  'actions/list-rows.action.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?select=*&limit=20',
    method: 'GET',
    headers: {
      ...LOGIN,
      'accept-profile': 'public',
    },
    body: null,
  },
  'actions/upsert-row.action.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?columns=%22name%22&select=*',
    method: 'POST',
    headers: {
      ...LOGIN,
      accept: 'application/vnd.pgrst.object+json',
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'resolution=merge-duplicates, return=representation',
    },
    body: '[{"name":"b"}]',
  },
  'helpers/record-based/create-records.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?columns=%22name%22&select=*',
    method: 'POST',
    headers: {
      ...LOGIN,
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'return=representation',
    },
    body: '[{"name":"b"}]',
  },
  'helpers/record-based/delete-records.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?id=eq.2&select=*',
    method: 'DELETE',
    headers: {
      ...LOGIN,
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'count=exact, return=representation',
    },
    body: null,
  },
  'helpers/record-based/search-records.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?select=*&id=eq.2&offset=0&limit=10',
    method: 'GET',
    headers: {
      ...LOGIN,
      'accept-profile': 'public',
      prefer: 'count=exact',
    },
    body: null,
  },
  'helpers/record-based/update-records.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?id=eq.2&select=*',
    method: 'PATCH',
    headers: {
      ...LOGIN,
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'count=exact, return=representation',
    },
    body: '{"name":"b"}',
  },
  'helpers/record-based/upsert-records.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?columns=%22name%22&select=*',
    method: 'POST',
    headers: {
      ...LOGIN,
      'content-profile': 'public',
      'content-type': 'application/json',
      prefer: 'resolution=merge-duplicates, return=representation',
    },
    body: '[{"name":"b"}]',
  },
  'triggers/new-row.trigger.ts': {
    url: 'https://p1.supabase.co/rest/v1/my_rows-2?select=*&order=created_at.desc&limit=50',
    method: 'GET',
    headers: {
      ...LOGIN,
      'accept-profile': 'public',
    },
    body: null,
  },
};

/** the arguments of all calls of from() in a file; those of Array.from() and the like are left out */
const getTableArguments = (file: string, text: string): string[] => {
  const found: string[] = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ((ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'from') ||
        (ts.isElementAccessExpression(node.expression) &&
          /^['"`]from['"`]$/.test(node.expression.argumentExpression.getText()))) &&
      !['Array', 'Buffer', 'Object'].includes(node.expression.expression.getText())
    ) {
      found.push(node.arguments.map((argument) => argument.getText()).join(', '));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

describe('Supabase: the name of a table', () => {
  let addresses: string[];
  let requests: unknown[];

  beforeEach(() => {
    addresses = [];
    requests = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
      addresses.push(String(url));
      const headers: Record<string, string> = {};
      new Headers(init?.headers).forEach((value, name) => {
        // without the version of the client library
        if (name !== 'x-client-info') {
          headers[name] = value;
        }
      });
      requests.push({ url: String(url), method: init?.method, headers, body: init?.body ?? null });
      return new Response(JSON.stringify([{ id: 2 }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/1' },
      });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** the path as it is sent, without the options of the request; URL has already resolved ".." in it */
  const getPaths = () =>
    addresses.map((address) => new URL(address)).map((u) => u.origin + u.pathname);

  describe.each(Object.entries(PLACES))('in %s', (file, run) => {
    it('sends the whole request for a usual name as before', async () => {
      await run('my_rows-2');
      expect(requests).toEqual([REQUESTS[file]]);
    });

    it.each([
      ['rows', 'rows'],
      ['my_rows-2', 'my_rows-2'],
      ['My rows', 'My%20rows'],
      ['größe', 'gr%C3%B6%C3%9Fe'],
      ['a:b@c,d;e=f+g$h&i', 'a:b@c,d;e=f+g$h&i'],
      ["(a)'b'!*~", "(a)'b'!*~"],
      ['..rows', '..rows'],
    ])('sends "%s" as before', async (tableName, sent) => {
      await run(tableName);
      expect(getPaths()).toEqual([`${HOST}${REST}${sent}`]);
      // the address that the client made without the function
      expect(new URL(`${HOST}${REST}${tableName}`).pathname).toBe(`${REST}${sent}`);
    });

    it.each([
      ['../../auth/v1/admin/users/U1', '..%2F..%2Fauth%2Fv1%2Fadmin%2Fusers%2FU1'],
      ['..\\..\\storage\\v1\\bucket\\B', '..%5C..%5Cstorage%5Cv1%5Cbucket%5CB'],
      ['a/../rows', 'a%2F..%2Frows'],
      ['/rows', '%2Frows'],
      ['rows?or=(id.gt.0)', 'rows%3For=(id.gt.0)'],
      ['rows#x', 'rows%23x'],
      ['%2e%2e', '%252e%252e'],
      ['..%2frows', '..%252frows'],
      ['rows ', 'rows%20'],
      ['ro\nws', 'ro%0Aws'],
    ])('sends "%s" as one name', async (tableName, sent) => {
      // the stand-in answers every address; only the address counts here
      await run(tableName);
      expect(getPaths()).toEqual([`${HOST}${REST}${sent}`]);
      expect(decodeURIComponent(sent)).toBe(tableName);
      expect([...new URL(addresses[0]).searchParams.values()]).not.toContain('(id.gt.0)');
    });

    it.each([
      ['no name', undefined],
      ['null', null],
      ['an empty name', ''],
      ['spaces', '  '],
      ['one dot', '.'],
      ['two dots', '..'],
      ['a list', ['rows']],
      ['a hash', { name: 'rows' }],
      ['half of a surrogate pair', 'rows\ud800'],
    ])('sends no request with %s', async (_name, tableName) => {
      const error = await run(tableName).then(
        () => undefined,
        (e: unknown) => e
      );
      expect(addresses).toEqual([]);
      expect(error).toBeInstanceOf(SupabaseError);
    });
  });

  it('names the table in the error', () => {
    expect(() => getSupabaseTablePath('..')).toThrow('".." is not the name of a table');
  });

  describe('in the source of the app', () => {
    const found = readdirSync(APP, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) =>
        getTableArguments(file, readFileSync(join(APP, file), 'utf8')).map((argument) => ({
          file: file.replace(/\\/g, '/'),
          argument,
        }))
      );

    it('goes through getSupabaseTablePath() in every call of from()', () => {
      expect(
        found.filter(({ argument }) => !/^getSupabaseTablePath\(.*\)$/s.test(argument))
      ).toEqual([]);
    });

    it('has a case above for every place', () => {
      expect(found.map(({ file }) => file).sort()).toEqual(Object.keys(PLACES).sort());
    });

    it.each([
      ['client.from(tableName)', ['tableName']],
      ['client\n  // the table\n  .from(\n tableName\n)\n.select()', ['tableName']],
      ["client.schema('a').from(`${a}`)", ['`${a}`']],
      ["client?.['from'](a)", ['a']],
      ['Array.from(a); Buffer.from(b)', []],
    ])('is found in %j', (text, expected) => {
      expect(getTableArguments('a.ts', text)).toEqual(expected);
    });
  });
});
