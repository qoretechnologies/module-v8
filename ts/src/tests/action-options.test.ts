// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { RunBrowseAiTask } from '../apps/browse-ai/actions';
import { BrowseAiError } from '../apps/browse-ai/constants';
import { run_sql as RunSeaTableSql } from '../apps/seatable/actions';
import { seatableClient } from '../apps/seatable/client';
import { SeaTableError } from '../apps/seatable/constants';

interface IRequest {
  method?: string;
  url: string;
  token?: string;
  body: unknown;
}

// The values of the action's options are the first argument of its function. The context has the connection's options;
// it has no options of the action.
const run = (action: any, values: unknown, context: unknown): Promise<any> =>
  action.api_function(values, undefined, context);

describe('actions use the values of their options', () => {
  let requests: IRequest[];
  let answers: Record<string, unknown>;

  beforeEach(() => {
    requests = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: any, init: any) => {
      const { pathname } = new URL(String(url));

      requests.push({
        method: init?.method,
        url: String(url),
        token: new Headers(init?.headers).get('Authorization') ?? undefined,
        body: init?.body === undefined ? undefined : JSON.parse(init.body),
      });

      return new Response(JSON.stringify(answers[pathname] ?? { error: `no answer for ${pathname}` }), {
        status: pathname in answers ? 200 : 404,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Returns the error of a call that has to fail before it sends a request. */
  const refused = async (call: Promise<unknown>): Promise<unknown> => {
    const error = await call.then(
      () => undefined,
      (e: unknown) => e
    );
    expect(requests).toEqual([]);

    return error;
  };

  describe('SeaTable "Run SQL"', () => {
    const service = 'https://seatable.example';
    const context = { conn_opts: { url: service, token: 'invented' } };
    const query = '/api-gateway/api/v2/dtables/base-1/sql/';
    const results = [{ Name: 'Ann' }];
    const metadata = [{ key: '0000', name: 'Name', type: 'text' }];

    beforeEach(() => {
      seatableClient.clearBaseTokenCache();
      answers = {
        '/api/v2.1/dtable/app-access-token/': { access_token: 'base-token', dtable_uuid: 'base-1' },
        [query]: { success: true, results, metadata },
      };
    });

    it('should send the query', async () => {
      const sql = "SELECT Name FROM `Table 1` WHERE Age = 0 AND Name <> '' LIMIT 5";

      await expect(run(RunSeaTableSql, { sql }, context)).resolves.toEqual({
        success: true,
        results,
        metadata,
      });
      expect(requests).toHaveLength(2);
      expect(requests[1]).toEqual({
        method: 'POST',
        url: `${service}${query}`,
        token: 'Bearer base-token',
        body: { sql, convert_keys: true },
      });
    });

    it('should send the query of the call, not one of the context', async () => {
      await run(RunSeaTableSql, { sql: 'SELECT 1' }, { ...context, opts: { sql: 'SELECT 2' } });

      expect(requests[1].body).toEqual({ sql: 'SELECT 1', convert_keys: true });
    });

    it.each([
      ['no values', undefined],
      ['no query', {}],
      ['an empty query', { sql: '' }],
      ['null as the query', { sql: null }],
    ])('should refuse %s before a request', async (_name, values) => {
      const error = await refused(run(RunSeaTableSql, values, context));

      expect(error).toBeInstanceOf(SeaTableError);
      expect((error as Error).message).toContain('sql');
    });
  });

  describe('Browse AI "Run Task"', () => {
    const context = { conn_opts: { token: 'invented' } };
    const task = { id: 'task-1', status: 'in-progress' };

    beforeEach(() => {
      answers = { '/v2/robots/robot-1/tasks': { result: task } };
    });

    const sent = (inputParameters: unknown) => [
      {
        method: 'POST',
        url: 'https://api.browse.ai/v2/robots/robot-1/tasks',
        token: 'Bearer invented',
        body: { inputParameters },
      },
    ];

    it("should send the values of the robot's parameters", async () => {
      const values = { originUrl: 'https://shop.example/?a=1&b=2', limit: 5, sizes: ['s', 'm'] };

      await expect(run(RunBrowseAiTask, { robot: 'robot-1', ...values }, context)).resolves.toEqual(
        task
      );
      expect(requests).toEqual(sent(values));
    });

    it('should send empty values, 0 and false', async () => {
      const values = { text: '', limit: 0, all: false, sizes: [], nothing: null };

      await run(RunBrowseAiTask, { robot: 'robot-1', ...values }, context);

      expect(requests).toEqual(sent(values));
    });

    it('should send no values if only the robot is given', async () => {
      await run(RunBrowseAiTask, { robot: 'robot-1' }, context);

      expect(requests).toEqual(sent({}));
    });

    it('should send the values of the call, not those of the context', async () => {
      const opts = { robot: 'robot-2', limit: 9, other: 'x' };

      await run(RunBrowseAiTask, { robot: 'robot-1', limit: 1 }, { ...context, opts });

      expect(requests).toEqual(sent({ limit: 1 }));
    });

    it.each([
      ['no values', undefined],
      ['no robot', { limit: 1 }],
      ['an empty robot', { robot: '', limit: 1 }],
    ])('should refuse %s before a request', async (_name, values) => {
      const error = await refused(run(RunBrowseAiTask, values, context));

      expect(error).toBeInstanceOf(BrowseAiError);
      expect((error as Error).message).toContain('robot');
    });
  });
});
