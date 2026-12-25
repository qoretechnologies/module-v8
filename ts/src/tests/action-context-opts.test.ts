// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// The module calls an action with the values of its options in the first argument and gives the action's context no
// opts (TypeScriptActionApiDataProvider::doRequestImpl()); an action that reads a value from context.opts loses what
// the user filled in, for every connection.  These tests call actions as the module does, with stand-ins for the
// services and made-up tokens, and check every app's actions for such reads.
import { IQoreAppActionWithFunction, QorusRequest } from '@qoretechnologies/ts-toolkit';
import * as fs from 'fs';
import { createServer, IncomingMessage, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import * as path from 'path';
import * as ts from 'typescript';
import { findActionsReadingContextOpts } from './action-context-opts-check';

// the Google Ads client is replaced: the tests see the customer ID that an action gives it
const googleAdsCustomers: { customer_id: string }[] = [];
jest.mock('../apps/google-ads/client', () => {
  // a customer whose every method resolves to an empty list, also of the objects it returns
  const stub = (): any =>
    new Proxy(async () => [], {
      get: (_target, prop) => (prop === 'then' ? undefined : stub()),
    });
  return {
    createGoogleAdsCustomer: (config: { customer_id: string }) => {
      googleAdsCustomers.push(config);
      return stub();
    },
  };
});

// imported after the mock
import * as GoogleAdsActions from '../apps/google-ads/actions';
import { RunBrowseAiTask } from '../apps/browse-ai/actions';
import { run_sql as RunSeaTableSql } from '../apps/seatable/actions';

const tsRoot = path.resolve(__dirname, '../..');

const readTsConfig = (): ts.CompilerOptions => {
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(tsRoot, 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined }
  );
  if (!config) throw new Error('cannot read tsconfig.json');
  return config.options;
};

const listTsFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) return listTsFiles(p);
    return entry.name.endsWith('.ts') && !/\.(test|spec)\.ts$/.test(entry.name) ? [p] : [];
  });

// the context that the module gives an action: the connection's options, no opts
const moduleContext = (conn_opts: Record<string, any>) => ({ conn_opts }) as any;

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
  });

describe("The values of an action's options in a call as the module makes it", () => {
  describe('the check of the apps', () => {
    it('finds no action that reads a value of its options from context.opts', () => {
      const files = listTsFiles(path.join(tsRoot, 'src/apps'));
      expect(files.length).toBeGreaterThan(1000);
      const findings = findActionsReadingContextOpts(files, readTsConfig(), tsRoot);
      expect(findings).toEqual([]);
    }, 300000);

    it('finds each form of such a read, and none where the action gives its values', () => {
      const file = path.join(__dirname, 'fixtures/context-opts/actions.ts');
      const lines = fs.readFileSync(file, 'utf-8').split('\n');
      // the name of the action whose api_function is at the given line
      const nameOf = (line: number) => {
        for (let i = line - 1; i >= 0; --i) {
          const m = lines[i].match(/^export const (\w+)/);
          if (m) return m[1];
        }
        return undefined;
      };
      const findings = findActionsReadingContextOpts([file], readTsConfig(), tsRoot);
      expect(findings.map((f) => nameOf(f.line)).sort()).toEqual([
        'badDirect',
        'badElement',
        'badHelper',
        'badHelperOfHelper',
        'badHelperWithObject',
        'badRequiredValues',
        'badSpread',
      ]);
    }, 120000);
  });

  describe('Google Ads', () => {
    beforeEach(() => {
      googleAdsCustomers.length = 0;
    });

    const connection = {
      token: 'made-up-token',
      developer_token: 'made-up-developer-token',
      oauth2_client_id: 'made-up-id',
      oauth2_client_secret: 'made-up-secret',
      oauth2_refresh_token: 'made-up-refresh-token',
    };

    // the actions that make their requests with the Google Ads client
    const clientActions = Object.entries(GoogleAdsActions).filter(
      ([name]) => !/ContactsToCustomerList|ContactsFromCustomerList/.test(name)
    ) as [string, IQoreAppActionWithFunction][];

    it('has the actions that use the client', () => {
      expect(clientActions.length).toBeGreaterThanOrEqual(36);
    });

    it.each(clientActions)(
      '%s gives the client the customer ID of its options',
      async (_name, action) => {
        // every option of the action has a value, as a user fills them in
        const obj: Record<string, any> = {};
        for (const [key, option] of Object.entries((action as any).options ?? {})) {
          obj[key] = (option as any).type === 'int' || (option as any).type === 'number' ? 1 : '1';
        }
        obj.customer_id = '123-456-7890';
        try {
          await action.api_function(obj, undefined, moduleContext(connection));
        } catch (error) {
          // an action can refuse the made-up values of its other options; a value missing from the context is the fault
          expect(String(error)).not.toMatch(/Missing required values/);
        }
        expect(googleAdsCustomers.map((c) => c.customer_id)).toContain('123-456-7890');
      }
    );

    it.each([
      ['AddContactsToCustomerList', (GoogleAdsActions as any).AddContactsToCustomerList],
      ['RemoveContactsFromCustomerList', (GoogleAdsActions as any).RemoveContactsFromCustomerList],
    ])('%s sends its request for the customer ID of its options', async (_name, action) => {
      const urls: string[] = [];
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (input: any) => {
        urls.push(String(input));
        return new Response(JSON.stringify({ error: { message: 'stand-in' } }), { status: 400 });
      });
      try {
        await expect(
          (action as IQoreAppActionWithFunction).api_function(
            {
              customer_id: '123-456-7890',
              user_list_id: '42',
              contacts: [{ email: 'a@example.com' }],
            },
            undefined,
            moduleContext(connection)
          )
        ).rejects.toThrow();
        expect(urls[0]).toContain('/customers/1234567890/');
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe('SeaTable', () => {
    let server: Server;
    let url: string;
    const requests: { path: string; body: string; authorization?: string }[] = [];

    beforeAll(async () => {
      server = createServer(async (req, res) => {
        const body = await readBody(req);
        requests.push({ path: req.url ?? '', body, authorization: req.headers.authorization });
        res.setHeader('Content-Type', 'application/json');
        if (req.url?.includes('app-access-token')) {
          res.end(
            JSON.stringify({
              access_token: 'made-up-base-token',
              dtable_uuid: 'base-1',
              dtable_server: url,
            })
          );
          return;
        }
        res.end(JSON.stringify({ success: true, results: [{ n: 1 }], metadata: [] }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('run_sql sends the SQL of its options', async () => {
      const action = RunSeaTableSql as IQoreAppActionWithFunction;
      const result = await action.api_function(
        { sql: 'SELECT 1 FROM Table1' },
        undefined,
        moduleContext({ token: 'made-up-api-token', url })
      );
      expect(result.results).toEqual([{ n: 1 }]);
      const sql = requests.find((r) => r.path.endsWith('/sql/'));
      expect(sql).toBeDefined();
      expect(JSON.parse(sql!.body).sql).toBe('SELECT 1 FROM Table1');
      expect(sql!.authorization).toBe('Bearer made-up-base-token');
    });
  });

  describe('Browse AI', () => {
    it('run_task sends the input parameters of its options', async () => {
      const calls: any[] = [];
      const postSpy = jest.spyOn(QorusRequest, 'post').mockImplementation((async (config: any) => {
        calls.push(config);
        return { data: { result: { robotTask: { id: 't1' } } } };
      }) as any);
      try {
        const action = RunBrowseAiTask as IQoreAppActionWithFunction;
        await action.api_function(
          { robot: 'r1', title: 'my task', originUrl: 'https://example.com', limit: 5 },
          undefined,
          moduleContext({ token: 'made-up-token' })
        );
        expect(calls).toHaveLength(1);
        expect(calls[0].path).toBe('/v2/robots/r1/tasks');
        expect(calls[0].data).toEqual({
          inputParameters: { originUrl: 'https://example.com', limit: 5 },
        });
      } finally {
        postSpy.mockRestore();
      }
    });
  });
});
