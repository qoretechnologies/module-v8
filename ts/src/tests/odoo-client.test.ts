// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  createOdooClient,
  getOdooDomain,
  getOdooEndpoint,
  getOdooServerUrl,
  ODOO_REQUEST_TIMEOUT,
} from '../apps/odoo/client';
import { getOdooConnectionOptions } from '../apps/odoo/connection-options';
import { ODOO_CONN_OPTIONS, OdooError, OdooOptionError } from '../apps/odoo/constants';
import odoo from '../apps/odoo';
import { getOdooConnection } from '../apps/odoo/helpers/constants';
import { GetOdooLead, ListOdooLeads } from '../apps/odoo/actions';
import { getOdooLeadTagAllowedValues } from '../apps/odoo/helpers/get-tag-allowed-values';

type TFetchCall = { url: string; headers: Record<string, string>; body: any; signal?: AbortSignal };

let fetchMock: jest.SpyInstance;
let calls: TFetchCall[] = [];

const respond = (...bodies: Array<{ status?: number; body: unknown } | Error>) => {
  for (const item of bodies) {
    if (item instanceof Error) {
      fetchMock.mockRejectedValueOnce(item);
      continue;
    }
    const text = typeof item.body === 'string' ? item.body : JSON.stringify(item.body);
    fetchMock.mockResolvedValueOnce(new Response(text, { status: item.status ?? 200 }));
  }
};

beforeEach(() => {
  // a request without a queued response fails the test
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => {
    throw new Error('unexpected request');
  });
});

afterEach(() => {
  fetchMock.mockRestore();
});

const recordCalls = () =>
  fetchMock.mock.calls.map(([url, init]: [string, RequestInit]) => ({
    url,
    headers: init.headers as Record<string, string>,
    body: JSON.parse(init.body as string),
    signal: init.signal ?? undefined,
  }));

describe('getOdooServerUrl', () => {
  it.each([
    ['https://erp.example.com', 'https://erp.example.com'],
    ['https://erp.example.com/', 'https://erp.example.com'],
    ['  https://erp.example.com//  ', 'https://erp.example.com'],
    ['erp.example.com', 'https://erp.example.com'],
    ['erp.example.com:8443', 'https://erp.example.com:8443'],
    ['http://127.0.0.1:8169', 'http://127.0.0.1:8169'],
    ['HTTP://ERP.Example.com:8069/', 'http://erp.example.com:8069'],
    ['http://192.168.1.20:8069/odoo', 'http://192.168.1.20:8069'],
    ['https://erp.example.com/odoo/action-42', 'https://erp.example.com'],
    ['https://erp.example.com/web', 'https://erp.example.com'],
    ['https://example.com/erp', 'https://example.com/erp'],
    ['https://example.com/erp/odoo', 'https://example.com/erp'],
    ['https://mycompany.odoo.com', 'https://mycompany.odoo.com'],
  ])('accepts %j as %j', (value, url) => {
    expect(getOdooServerUrl(value)).toBe(url);
  });

  it.each([
    '',
    '   ',
    'ftp://erp.example.com',
    'javascript://erp.example.com',
    'https://erp.example.com?db=x',
    'https://erp.example.com/#home',
    'https://user:pass@erp.example.com',
    'https://erp example.com',
    'https://',
    42,
    undefined,
    null,
  ])('refuses %j with the option name and examples', (value) => {
    expect(() => getOdooServerUrl(value)).toThrow(
      /connection option "base_url" has the value .*which is not the URL of an Odoo server.*https:\/\/erp\.example\.com/
    );
  });
});

describe('getOdooEndpoint', () => {
  it.each([
    ['mycompany', 'https://mycompany.odoo.com', 'mycompany'],
    ['MyCompany', 'https://mycompany.odoo.com', 'mycompany'],
    ['mycompany.odoo.com', 'https://mycompany.odoo.com', 'mycompany'],
    ['https://mycompany.odoo.com/', 'https://mycompany.odoo.com', 'mycompany'],
  ])('uses the Odoo Online subdomain %j', (subdomain, url, database) => {
    expect(getOdooEndpoint({ subdomain, username: 'u', password: 'p' })).toEqual({
      url,
      database,
      api: 'jsonrpc',
    });
  });

  it.each(['my.company', 'https://mycompany.example.com/x', 'my_company', '-mycompany'])(
    'refuses the subdomain %j',
    (subdomain) => {
      expect(() => getOdooEndpoint({ subdomain, username: 'u', password: 'p' })).toThrow(
        /connection option "subdomain" has the value .* which is not a host name/
      );
    }
  );

  it('prefers the server URL to the subdomain, and takes the database from its own option', () => {
    expect(
      getOdooEndpoint({
        subdomain: 'ignored',
        base_url: 'http://127.0.0.1:8169',
        database: 'kestrel',
        username: 'u',
        password: 'p',
      })
    ).toEqual({ url: 'http://127.0.0.1:8169', database: 'kestrel', api: 'jsonrpc' });
  });

  it('overrides the Odoo Online database name with the database option', () => {
    expect(
      getOdooEndpoint({ subdomain: 'mycompany', database: ' mycompany-prod ', api_key: 'k' })
    ).toEqual({ url: 'https://mycompany.odoo.com', database: 'mycompany-prod', api: 'json2' });
  });

  it('uses the JSON-2 API with an API key, without a database for a self-hosted server', () => {
    expect(getOdooEndpoint({ base_url: 'erp.example.com', api_key: 'key' })).toEqual({
      url: 'https://erp.example.com',
      database: undefined,
      api: 'json2',
    });
  });

  it('prefers the API key to the user name and password', () => {
    expect(
      getOdooEndpoint({ base_url: 'erp.example.com', api_key: 'key', username: 'u', password: 'p' })
        .api
    ).toBe('json2');
  });

  it('needs a database to log in with a password to a self-hosted server', () => {
    expect(() =>
      getOdooEndpoint({ base_url: 'erp.example.com', username: 'u', password: 'p' })
    ).toThrow(/needs the "database" option to log in with a user name and password/);
  });

  it('needs the subdomain or the server URL', () => {
    expect(() => getOdooEndpoint({ username: 'u', password: 'p' })).toThrow(
      /needs the "subdomain" option .* or the "base_url" option/
    );
    expect(() => getOdooEndpoint({ subdomain: '  ', base_url: '', api_key: 'k' })).toThrow(
      /needs the "subdomain" option/
    );
  });

  it.each([
    [{ subdomain: 'mycompany' }],
    [{ subdomain: 'mycompany', api_key: ' ', username: ' ', password: ' ' }],
    [{ base_url: 'erp.example.com', database: 'erp' }],
  ])('needs an API key or a user name and password: %j', (connection) => {
    expect(() => getOdooEndpoint(connection)).toThrow(
      /needs the "api_key" option \(Odoo 19 and later\), or the "username" and "password" options/
    );
  });

  it.each([
    ['password', 'username', { subdomain: 'mycompany', username: 'u' }],
    ['password', 'username', { subdomain: 'mycompany', username: 'u', password: '  ' }],
    ['username', 'password', { subdomain: 'mycompany', password: 'p' }],
    [
      'username',
      'password',
      { subdomain: 'mycompany', api_key: ' ', username: ' ', password: 'p' },
    ],
    ['username', 'password', { base_url: 'erp.example.com', database: 'erp', password: 'p' }],
  ])('names the missing %s when only the %s is given: %j', (missing, given, connection) => {
    expect(() => getOdooEndpoint(connection)).toThrow(
      `the Odoo connection needs the "${missing}" option with the "${given}" option, or the "api_key" option ` +
        '(Odoo 19 and later) in their place'
    );
  });

  it.each([
    [{ subdomain: 'mycompany', api_key: 'k', username: 'u' }],
    [{ subdomain: 'mycompany', api_key: 'k', password: 'p' }],
  ])('uses the API key in place of an incomplete user name and password: %j', (connection) => {
    expect(getOdooEndpoint(connection)).toEqual({
      url: 'https://mycompany.odoo.com',
      database: 'mycompany',
      api: 'json2',
    });
  });

  it.each(['my db', 'db;drop', '_db', 'dé'])('refuses the database name %j', (database) => {
    expect(() => getOdooEndpoint({ subdomain: 'mycompany', database, api_key: 'k' })).toThrow(
      /connection option "database" has the value .* which is not an Odoo database name/
    );
  });
});

describe('the option errors of the connection', () => {
  // the server raises an error with this "err" property as CONNECTION-OPTION-ERROR, with its message (qore#8493)
  const optionError = (fn: () => unknown): OdooOptionError => {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(OdooOptionError);
      expect(error).toBeInstanceOf(OdooError);
      expect((error as OdooOptionError).err).toBe('CONNECTION-OPTION-ERROR');
      return error as OdooOptionError;
    }
    throw new Error('no error was thrown');
  };

  it.each([
    ['base_url', { base_url: 'ftp://erp.example.com', api_key: 'k' }],
    ['subdomain', { subdomain: 'not a host', api_key: 'k' }],
    ['database', { subdomain: 'mycompany', database: 'bad name!', api_key: 'k' }],
    ['database', { base_url: 'erp.example.com', username: 'u', password: 'p' }],
  ])('name the option %s', (option, connection) => {
    expect(optionError(() => getOdooEndpoint(connection)).option).toBe(option);
  });

  it.each([
    ['password', { subdomain: 'mycompany', username: 'u' }],
    ['username', { base_url: 'erp.example.com', database: 'erp', password: 'p' }],
  ])('name the missing %s of an incomplete user name and password', (option, connection) => {
    expect(optionError(() => getOdooEndpoint(connection)).option).toBe(option);
  });

  it.each([[{ username: 'u', password: 'p' }], [{ subdomain: 'mycompany' }]])(
    'say which options are needed for %p',
    (connection) => {
      expect(optionError(() => getOdooEndpoint(connection)).option).toBeUndefined();
    }
  );

  it('are thrown by the post-auth function of the app, which the connection raises', () => {
    const app = odoo('en');
    expect(() =>
      app.rest_modifiers.set_options_post_auth({
        conn_opts: { base_url: 'ftp://x', api_key: 'k' },
      } as any)
    ).toThrow(OdooOptionError);
  });
});

describe('the connection options of the app', () => {
  const USER_OPTIONS = ['subdomain', 'base_url', 'database', 'api_key', 'username', 'password'];

  it('lists the six user options first, as their two alternatives, and the internal ones last', () => {
    expect(Object.keys(ODOO_CONN_OPTIONS)).toEqual([...USER_OPTIONS, 'url', 'ping_body']);
    // the app passes the same object, in the same order, to the connection form
    expect(Object.keys(odoo('en').rest_modifiers.options)).toEqual(Object.keys(ODOO_CONN_OPTIONS));
  });

  it.each(USER_OPTIONS)('describes the user option %s', (name) => {
    const option = ODOO_CONN_OPTIONS[name as keyof typeof ODOO_CONN_OPTIONS] as Record<
      string,
      unknown
    >;
    expect(option.type).toBe('string');
    for (const key of ['display_name', 'short_desc', 'desc']) {
      expect(typeof option[key]).toBe('string');
      expect((option[key] as string).trim()).not.toBe('');
    }
  });

  it('marks the secrets as sensitive', () => {
    const sensitive = Object.entries(ODOO_CONN_OPTIONS)
      .filter(([, option]) => (option as { sensitive?: boolean }).sensitive)
      .map(([name]) => name);
    expect(sensitive).toEqual(['api_key', 'password', 'ping_body']);
  });

  it.each(['url', 'ping_body'])('has no display name for the internal option %s', (name) => {
    expect(ODOO_CONN_OPTIONS[name as keyof typeof ODOO_CONN_OPTIONS]).not.toHaveProperty(
      'display_name'
    );
  });

  it.each([
    ['subdomain', 'base_url'],
    ['base_url', 'subdomain'],
    ['username', 'password'],
    ['password', 'username'],
  ])('names the alternative or partner of %s in its description', (name, other) => {
    const option = ODOO_CONN_OPTIONS[name as keyof typeof ODOO_CONN_OPTIONS] as {
      desc: string;
      short_desc: string;
    };
    const text = `${option.short_desc} ${option.desc}`.toLowerCase();
    const words: Record<string, RegExp> = {
      subdomain: /subdomain/,
      base_url: /server url/,
      username: /user name/,
      password: /password/,
    };
    expect(text).toMatch(words[other]);
  });

  it('says that the API key replaces the user name and password', () => {
    expect(ODOO_CONN_OPTIONS.api_key.desc).toMatch(/user name and password are not used/);
  });
});

describe('the connection test of the app', () => {
  const rules = odoo('en').rest_modifiers.ping_response_errors;

  it('recognizes an error and a refused login in a successful JSON-RPC answer (qore#8494)', () => {
    expect(rules).toEqual([
      { path: 'error', message: 'Odoo returned an error', message_path: 'error.data.message' },
      {
        path: 'result',
        value: false,
        message:
          'Odoo refused the user name or password; check the "username", "password" and "database" options',
      },
    ]);
  });
});

describe('getOdooDomain', () => {
  it('returns an empty domain for no domain', () => {
    expect(getOdooDomain()).toEqual([]);
    expect(getOdooDomain([])).toEqual([]);
    expect(getOdooDomain({})).toEqual([]);
  });

  it('wraps a single condition', () => {
    expect(getOdooDomain(['name', 'ilike', 'acme'])).toEqual([['name', 'ilike', 'acme']]);
  });

  it('keeps a list of conditions and operators', () => {
    const domain = [
      ['active', '=', true],
      '|',
      ['type', '=', 'lead'],
      ['type', '=', 'opportunity'],
    ];
    expect(getOdooDomain(domain)).toBe(domain);
    const negated = ['!', ['active', '=', true]];
    expect(getOdooDomain(negated)).toBe(negated);
  });

  it('turns an object into equality conditions', () => {
    expect(getOdooDomain({ active: true, team_id: 4 })).toEqual([
      ['active', '=', true],
      ['team_id', '=', 4],
    ]);
  });
});

describe('the JSON-2 client', () => {
  const connection = {
    base_url: 'http://127.0.0.1:8169/',
    database: 'kestrel',
    api_key: ' secret ',
  };

  it('calls the model methods with named arguments, the key as a bearer token and the database header', async () => {
    respond(
      { body: [{ id: 1, name: 'A' }] },
      { body: [{ id: 1, name: 'A' }] },
      { body: [17] },
      { body: true },
      { body: true },
      { body: { name: { type: 'char' } } }
    );
    const client = await createOdooClient(connection);
    expect(fetchMock).not.toHaveBeenCalled();

    await expect(
      client.searchRead('res.partner', { active: true }, ['name'], {
        offset: 10,
        limit: 5,
        order: 'id desc',
        context: { lang: 'en_US' },
      })
    ).resolves.toEqual([{ id: 1, name: 'A' }]);
    await expect(client.read('res.partner', 1, ['name'])).resolves.toEqual([{ id: 1, name: 'A' }]);
    await expect(client.create('res.partner', { name: 'B' })).resolves.toBe(17);
    await expect(client.update('res.partner', [1, 2], { name: 'C' })).resolves.toBe(true);
    await expect(client.delete('res.partner', 3)).resolves.toBe(true);
    await expect(client.getFields('res.partner', ['type'])).resolves.toEqual({
      name: { type: 'char' },
    });

    calls = recordCalls();
    expect(calls.map((call) => call.url)).toEqual([
      'http://127.0.0.1:8169/json/2/res.partner/search_read',
      'http://127.0.0.1:8169/json/2/res.partner/read',
      'http://127.0.0.1:8169/json/2/res.partner/create',
      'http://127.0.0.1:8169/json/2/res.partner/write',
      'http://127.0.0.1:8169/json/2/res.partner/unlink',
      'http://127.0.0.1:8169/json/2/res.partner/fields_get',
    ]);
    expect(calls.map((call) => call.body)).toEqual([
      {
        domain: [['active', '=', true]],
        fields: ['name'],
        offset: 10,
        limit: 5,
        order: 'id desc',
        context: { lang: 'en_US' },
      },
      { ids: [1], fields: ['name'] },
      { vals_list: [{ name: 'B' }] },
      { ids: [1, 2], vals: { name: 'C' } },
      { ids: [3] },
      { attributes: ['type'] },
    ]);
    for (const call of calls) {
      expect(call.headers).toMatchObject({
        Authorization: 'bearer secret',
        'X-Odoo-Database': 'kestrel',
        'Content-Type': 'application/json',
      });
      expect(call.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('leaves out empty arguments and the database header when there is no database', async () => {
    respond({ body: [] }, { body: [] }, { body: {} });
    const client = await createOdooClient({ base_url: 'https://erp.example.com', api_key: 'k' });
    await client.searchRead('crm.lead');
    await client.read('crm.lead', [4, 5]);
    await client.getFields('crm.lead');
    calls = recordCalls();
    expect(calls.map((call) => call.body)).toEqual([{ domain: [] }, { ids: [4, 5] }, {}]);
    expect(calls[0].headers['X-Odoo-Database']).toBeUndefined();
  });

  it('reports the Odoo error of a failed call', async () => {
    respond({
      status: 403,
      body: {
        name: 'odoo.exceptions.AccessError',
        message: 'You are not allowed to access Partner records.',
        arguments: [],
      },
    });
    const client = await createOdooClient(connection);
    await expect(client.read('res.partner', 1)).rejects.toThrow(
      'Odoo returned HTTP 403 for http://127.0.0.1:8169/json/2/res.partner/read: AccessError: ' +
        'You are not allowed to access Partner records.'
    );
  });

  it('points at the server URL and version for a missing JSON-2 API', async () => {
    respond({ status: 404, body: '<html>Not Found</html>' });
    const client = await createOdooClient(connection);
    await expect(client.read('res.partner', 1)).rejects.toThrow(
      /HTTP 404 .*<html>Not Found<\/html>; check the server URL, and that the server is Odoo 19 or later/
    );
  });

  it('refuses a response that is not JSON', async () => {
    respond({ body: '<html>login</html>' });
    const client = await createOdooClient(connection);
    await expect(client.searchRead('res.partner')).rejects.toThrow(
      /returned a response that is not JSON .*<html>login<\/html>/
    );
  });

  it('reports a server it cannot reach, with the reason', async () => {
    respond(
      new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:8169') }),
      new TypeError('fetch failed'),
      Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
    );
    const client = await createOdooClient(connection);
    const url = 'http://127.0.0.1:8169/json/2/res.partner/search_read';
    await expect(client.searchRead('res.partner')).rejects.toThrow(
      `cannot reach the Odoo server at ${url}: fetch failed (connect ECONNREFUSED 127.0.0.1:8169)`
    );
    await expect(client.searchRead('res.partner')).rejects.toThrow(
      new RegExp(`cannot reach the Odoo server at ${url}: fetch failed$`)
    );
    await expect(client.searchRead('res.partner')).rejects.toThrow(
      `cannot reach the Odoo server at ${url}: The operation was aborted due to timeout`
    );
  });

  it('does not blame the server URL for an Odoo error of a missing model', async () => {
    respond({
      status: 404,
      body: {
        name: 'werkzeug.exceptions.NotFound',
        message: "the model 'no.such.model' does not exist",
      },
    });
    const client = await createOdooClient(connection);
    const failure = client.read('no.such.model', 1);
    await expect(failure).rejects.toThrow(
      'Odoo returned HTTP 404 for http://127.0.0.1:8169/json/2/no.such.model/read: NotFound: the model ' +
        "'no.such.model' does not exist"
    );
    await expect(failure).rejects.not.toThrow(/check the server URL/);
  });

  it('refuses a create response without an ID', async () => {
    respond({ body: [] });
    const client = await createOdooClient(connection);
    await expect(client.create('res.partner', { name: 'x' })).rejects.toThrow(
      'Odoo did not return the ID of the new res.partner record: []'
    );
  });

  it('reports a write that Odoo answers with false', async () => {
    respond({ body: false });
    const client = await createOdooClient(connection);
    await expect(client.update('res.partner', 1, { name: 'x' })).resolves.toBe(false);
  });

  it('reports an empty response', async () => {
    respond({ body: '' });
    const client = await createOdooClient(connection);
    await expect(client.searchRead('res.partner')).rejects.toThrow(
      'Odoo returned an empty response for http://127.0.0.1:8169/json/2/res.partner/search_read'
    );
  });

  it('reports a response whose body cannot be read, as a server it cannot reach', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => {
        throw Object.assign(new Error('The operation was aborted due to timeout'), {
          name: 'TimeoutError',
        });
      },
    } as unknown as Response);
    const client = await createOdooClient(connection);
    await expect(client.searchRead('res.partner')).rejects.toThrow(
      'cannot reach the Odoo server at http://127.0.0.1:8169/json/2/res.partner/search_read: The operation was ' +
        'aborted due to timeout'
    );
  });

  it('reports every failure as an Odoo error', async () => {
    respond(
      { status: 500, body: { name: 'builtins.ValueError', message: 'x' } },
      new TypeError('fetch failed')
    );
    const client = await createOdooClient(connection);
    await expect(client.read('res.partner', 1)).rejects.toBeInstanceOf(OdooError);
    await expect(client.read('res.partner', 1)).rejects.toBeInstanceOf(OdooError);
    await expect(createOdooClient({ base_url: 'ftp://x', api_key: 'k' })).rejects.toBeInstanceOf(
      OdooError
    );
    await expect(createOdooClient({ subdomain: 'a.b', api_key: 'k' })).rejects.toBeInstanceOf(
      OdooError
    );
    await expect(createOdooClient({ subdomain: 'a' })).rejects.toBeInstanceOf(OdooError);
  });

  it('sends the database of an Odoo Online connection with an API key', async () => {
    respond({ body: [] });
    const client = await createOdooClient({ subdomain: 'MyCompany.odoo.com', api_key: 'k' });
    await client.read('res.partner', 1);
    expect(recordCalls()[0]).toMatchObject({
      url: 'https://mycompany.odoo.com/json/2/res.partner/read',
      headers: { Authorization: 'bearer k', 'X-Odoo-Database': 'mycompany' },
    });
  });

  it('calls a server published under a path below that path', async () => {
    respond({ body: [] });
    const client = await createOdooClient({ base_url: 'https://example.com/erp/', api_key: 'k' });
    await client.read('res.partner', 1);
    expect(recordCalls()[0].url).toBe('https://example.com/erp/json/2/res.partner/read');
  });

  it('limits each request in time', async () => {
    respond({ body: [] });
    const client = await createOdooClient(connection);
    await client.read('res.partner', 1);
    const signal = recordCalls()[0].signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    expect(ODOO_REQUEST_TIMEOUT).toBe(60_000);
  });
});

describe('the method calls of the clients', () => {
  it('calls a method of records through JSON-2 with the IDs and the context as named arguments', async () => {
    respond({ body: true }, { body: { res_model: 'stock.backorder.confirmation' } });
    const client = await createOdooClient({ base_url: 'http://127.0.0.1:8169', api_key: 'secret' });

    await expect(client.callMethod('purchase.order', 'button_confirm', 4)).resolves.toBe(true);
    await expect(
      client.callMethod('stock.picking', 'button_validate', [1, 2], { skip_backorder: true })
    ).resolves.toEqual({ res_model: 'stock.backorder.confirmation' });

    calls = recordCalls();
    expect(calls.map((call) => [call.url, call.body])).toEqual([
      ['http://127.0.0.1:8169/json/2/purchase.order/button_confirm', { ids: [4] }],
      [
        'http://127.0.0.1:8169/json/2/stock.picking/button_validate',
        { ids: [1, 2], context: { skip_backorder: true } },
      ],
    ]);
  });

  it('calls a method of records through JSON-RPC with the IDs as its argument and the context', async () => {
    const rpc = (result: unknown) => ({ body: { jsonrpc: '2.0', id: 1, result } });
    respond(rpc(7), rpc(true), rpc(true));
    const client = await createOdooClient({
      base_url: 'http://127.0.0.1:8169',
      database: 'kestrel',
      username: 'admin',
      password: 'pw',
    });

    await client.callMethod('sale.order', 'action_confirm', 9);
    await client.callMethod('stock.picking', 'button_validate', 3, { skip_backorder: true });

    expect(recordCalls().map((call) => call.body.params.args)).toEqual([
      ['kestrel', 'admin', 'pw'],
      ['kestrel', 7, 'pw', 'sale.order', 'action_confirm', [[9]], {}],
      [
        'kestrel',
        7,
        'pw',
        'stock.picking',
        'button_validate',
        [[3]],
        { context: { skip_backorder: true } },
      ],
    ]);
  });

  it('passes create context and calls default_get through JSON-2 (m5)', async () => {
    respond({ body: [42] }, { body: { company_id: 3 } });
    const json2 = await createOdooClient({ base_url: 'http://127.0.0.1:8169', api_key: 'secret' });
    await expect(
      json2.create('purchase.order', { partner_id: 8 }, { company_id: 3 })
    ).resolves.toBe(42);
    await expect(json2.defaultGet('purchase.order', ['company_id'])).resolves.toEqual({
      company_id: 3,
    });
    expect(recordCalls().map((call) => [call.url, call.body])).toEqual([
      [
        'http://127.0.0.1:8169/json/2/purchase.order/create',
        { vals_list: [{ partner_id: 8 }], context: { company_id: 3 } },
      ],
      [
        'http://127.0.0.1:8169/json/2/purchase.order/default_get',
        { fields: ['company_id'] },
      ],
    ]);
  });

  it('sends { fields } (not { fields_list }) on Odoo 19 JSON-2 default_get (B1 regression guard)', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if ('fields_list' in body || !Array.isArray(body.fields)) {
        return new Response(
          JSON.stringify({
            name: 'builtins.TypeError',
            message: "BaseModel.default_get() got an unexpected keyword argument 'fields_list'",
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ company_id: 3 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const json2 = await createOdooClient({ base_url: 'http://127.0.0.1:8169', api_key: 'secret' });
    await expect(json2.defaultGet('sale.order', ['company_id'])).resolves.toEqual({ company_id: 3 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body ?? '{}'));
    expect(sent).toEqual({ fields: ['company_id'] });
    expect(sent).not.toHaveProperty('fields_list');
  });

  it('passes create context and calls default_get through JSON-RPC (m5)', async () => {
    const rpc = (result: unknown) => ({ body: { jsonrpc: '2.0', id: 1, result } });
    respond(rpc(7), rpc(43), rpc({ company_id: 3 }));
    const jsonrpc = await createOdooClient({
      base_url: 'http://127.0.0.1:8169',
      database: 'kestrel',
      username: 'admin',
      password: 'pw',
    });
    await expect(
      jsonrpc.create('purchase.order', { partner_id: 8 }, { company_id: 3 })
    ).resolves.toBe(43);
    await expect(jsonrpc.defaultGet('purchase.order', ['company_id'])).resolves.toEqual({
      company_id: 3,
    });
    expect(recordCalls().map((call) => call.body.params.args)).toEqual([
      ['kestrel', 'admin', 'pw'],
      [
        'kestrel',
        7,
        'pw',
        'purchase.order',
        'create',
        [{ partner_id: 8 }],
        { context: { company_id: 3 } },
      ],
      ['kestrel', 7, 'pw', 'purchase.order', 'default_get', [['company_id']], {}],
    ]);
  });

  it('reports the error of a method that Odoo refuses', async () => {
    respond({
      status: 422,
      body: {
        name: 'odoo.exceptions.UserError',
        message: 'You cannot validate a transfer if no quantities are reserved.',
      },
    });
    const client = await createOdooClient({ base_url: 'http://127.0.0.1:8169', api_key: 'secret' });

    await expect(client.callMethod('stock.picking', 'button_validate', 1)).rejects.toThrow(
      'Odoo returned HTTP 422 for http://127.0.0.1:8169/json/2/stock.picking/button_validate: UserError: You cannot ' +
        'validate a transfer if no quantities are reserved.'
    );
  });
});

describe('the JSON-RPC client', () => {
  const connection = { subdomain: 'mycompany', username: ' admin@example.com ', password: 'pw' };
  const rpc = (result: unknown) => ({ body: { jsonrpc: '2.0', id: 1, result } });

  it('logs in once and calls the model methods with execute_kw', async () => {
    respond(rpc(7), rpc([{ id: 1 }]), rpc([{ id: 1 }]), rpc(21), rpc(true), rpc(true), rpc({}));
    const client = await createOdooClient(connection);
    await client.searchRead('crm.lead', ['type', '=', 'lead'], ['name'], { limit: 3 });
    await client.read('crm.lead', 1);
    await expect(client.create('crm.lead', { name: 'L' })).resolves.toBe(21);
    await client.update('crm.lead', 1, { name: 'M' });
    await client.delete('crm.lead', [1, 2]);
    await client.getFields('crm.lead', ['string']);

    calls = recordCalls();
    expect(calls.every((call) => call.url === 'https://mycompany.odoo.com/jsonrpc')).toBe(true);
    expect(calls.map((call) => call.body.params)).toEqual([
      { service: 'common', method: 'login', args: ['mycompany', 'admin@example.com', 'pw'] },
      {
        service: 'object',
        method: 'execute_kw',
        args: [
          'mycompany',
          7,
          'pw',
          'crm.lead',
          'search_read',
          [[['type', '=', 'lead']]],
          { fields: ['name'], limit: 3 },
        ],
      },
      {
        service: 'object',
        method: 'execute_kw',
        args: ['mycompany', 7, 'pw', 'crm.lead', 'read', [[1]], {}],
      },
      {
        service: 'object',
        method: 'execute_kw',
        args: ['mycompany', 7, 'pw', 'crm.lead', 'create', [{ name: 'L' }], {}],
      },
      {
        service: 'object',
        method: 'execute_kw',
        args: ['mycompany', 7, 'pw', 'crm.lead', 'write', [[1], { name: 'M' }], {}],
      },
      {
        service: 'object',
        method: 'execute_kw',
        args: ['mycompany', 7, 'pw', 'crm.lead', 'unlink', [[1, 2]], {}],
      },
      {
        service: 'object',
        method: 'execute_kw',
        args: ['mycompany', 7, 'pw', 'crm.lead', 'fields_get', [], { attributes: ['string'] }],
      },
    ]);
    // each request has its own id
    expect(new Set(calls.map((call) => call.body.id)).size).toBe(calls.length);
  });

  it('refuses a login that Odoo answers with false', async () => {
    respond(rpc(false));
    await expect(createOdooClient(connection)).rejects.toThrow(
      'Odoo refused the user name or password for database "mycompany" at https://mycompany.odoo.com'
    );
  });

  it('reports the Odoo error of a failed call', async () => {
    respond(rpc(7), {
      body: {
        jsonrpc: '2.0',
        id: 2,
        error: {
          code: 200,
          message: 'Odoo Server Error',
          data: { name: 'odoo.exceptions.ValidationError', message: 'Invalid field "x"' },
        },
      },
    });
    const client = await createOdooClient(connection);
    await expect(client.create('crm.lead', { x: 1 })).rejects.toThrow(
      'ValidationError: Invalid field "x"'
    );
  });

  it('reports a failed login request', async () => {
    respond({ status: 502, body: 'Bad Gateway' });
    await expect(createOdooClient(connection)).rejects.toThrow(
      'Odoo returned HTTP 502 for https://mycompany.odoo.com/jsonrpc: Bad Gateway'
    );
  });

  it('logs in to a self-hosted database', async () => {
    respond(rpc(2));
    await createOdooClient({
      base_url: 'http://127.0.0.1:8169',
      database: 'kestrel',
      username: 'admin',
      password: 'pw',
    });
    expect(recordCalls()[0]).toMatchObject({
      url: 'http://127.0.0.1:8169/jsonrpc',
      body: { params: { args: ['kestrel', 'admin', 'pw'] } },
    });
  });

  it('refuses invalid options before sending a request', async () => {
    await expect(createOdooClient({ subdomain: 'mycompany', username: 'u' })).rejects.toThrow(
      /needs the "password" option with the "username" option/
    );
    await expect(createOdooClient({ subdomain: 'mycompany' })).rejects.toThrow(
      /needs the "api_key" option/
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('getOdooConnection', () => {
  it('takes the Odoo options that are set from the connection options', () => {
    expect(
      getOdooConnection({
        conn_opts: {
          subdomain: 'mycompany',
          base_url: '',
          database: 'db',
          username: 'u',
          password: 'p',
          api_key: undefined,
          url: 'https://mycompany.odoo.com',
          token: 'not an Odoo option',
          ping_body: {},
        },
      })
    ).toEqual({ subdomain: 'mycompany', database: 'db', username: 'u', password: 'p' });
  });

  it('ignores values that are not strings', () => {
    expect(getOdooConnection({ conn_opts: { subdomain: 4, api_key: { key: 'x' } } })).toEqual({});
    expect(getOdooConnection({})).toEqual({});
  });

  it('refuses a missing context', () => {
    expect(() => getOdooConnection(undefined)).toThrow(OdooError);
  });
});

describe('getOdooConnectionOptions', () => {
  it('tests an API key connection with a JSON-2 call', () => {
    expect(
      getOdooConnectionOptions({
        base_url: 'http://127.0.0.1:8169/odoo',
        database: 'kestrel',
        api_key: ' k ',
      })
    ).toEqual({
      url: 'http://127.0.0.1:8169',
      ping_path: '/json/2/res.users/context_get',
      ping_body: {},
      headers: { Authorization: 'bearer k', 'X-Odoo-Database': 'kestrel' },
      ping_headers: { Authorization: 'bearer k', 'X-Odoo-Database': 'kestrel' },
    });
  });

  it('tests a password connection with a JSON-RPC login', () => {
    expect(
      getOdooConnectionOptions({ subdomain: 'mycompany.odoo.com', username: ' u ', password: 'p' })
    ).toEqual({
      url: 'https://mycompany.odoo.com',
      ping_path: '/jsonrpc',
      ping_body: {
        jsonrpc: '2.0',
        method: 'call',
        params: { service: 'common', method: 'login', args: ['mycompany', 'u', 'p'] },
        id: 1,
      },
    });
  });

  it('keeps the path of a server published under one in the ping path', () => {
    expect(
      getOdooConnectionOptions({ base_url: 'https://example.com/erp/', api_key: 'k' })
    ).toMatchObject({
      url: 'https://example.com/erp',
      ping_path: '/erp/json/2/res.users/context_get',
    });
    expect(
      getOdooConnectionOptions({
        base_url: 'https://example.com/erp/odoo/action-1',
        database: 'db',
        username: 'u',
        password: 'p',
      })
    ).toMatchObject({ url: 'https://example.com/erp', ping_path: '/erp/jsonrpc' });
  });

  it("adds the API key's headers to the connection's own headers", () => {
    const options = getOdooConnectionOptions(
      { subdomain: 'mycompany', api_key: 'k' },
      { 'X-Trace': '1', Authorization: 'replaced' }
    );
    expect(options.headers).toEqual({
      'X-Trace': '1',
      Authorization: 'bearer k',
      'X-Odoo-Database': 'mycompany',
    });
    expect(options.ping_headers).toEqual(options.headers);
  });

  it('reports a missing or invalid option as an Odoo error', () => {
    expect(() => getOdooConnectionOptions({ base_url: 'ftp://x', api_key: 'k' })).toThrow(
      OdooError
    );
    expect(() => getOdooConnectionOptions({})).toThrow(/needs the "subdomain" option/);
  });
});

describe('actions and lookups', () => {
  const context = {
    conn_opts: {
      base_url: 'http://127.0.0.1:8169',
      database: 'kestrel',
      api_key: 'secret',
    },
  } as any;

  it('send the self-hosted connection options with the request of an action', async () => {
    respond({ body: [{ id: 5, name: 'Lead' }] });
    if (!('api_function' in GetOdooLead)) {
      throw new Error('api_function not found in action');
    }
    await expect(
      GetOdooLead.api_function({ lead_id: 5, fields: ['name'] }, undefined, context)
    ).resolves.toEqual({
      id: 5,
      name: 'Lead',
    });
    expect(recordCalls()).toEqual([
      expect.objectContaining({
        url: 'http://127.0.0.1:8169/json/2/crm.lead/read',
        headers: expect.objectContaining({
          Authorization: 'bearer secret',
          'X-Odoo-Database': 'kestrel',
        }),
        body: { ids: [5], fields: ['name'] },
      }),
    ]);
  });

  it('send them with the request of a list action', async () => {
    respond({ body: [] });
    if (!('api_function' in ListOdooLeads)) {
      throw new Error('api_function not found in action');
    }
    await ListOdooLeads.api_function({}, undefined, context);
    expect(recordCalls()[0]).toMatchObject({
      url: 'http://127.0.0.1:8169/json/2/crm.lead/search_read',
      headers: { Authorization: 'bearer secret', 'X-Odoo-Database': 'kestrel' },
    });
  });

  it('send them with the request of a lookup', async () => {
    // the fields of the model, then the records
    respond(
      { body: { id: { type: 'integer' }, name: { type: 'char' } } },
      { body: [{ id: 1, name: 'Tag' }] }
    );
    await expect(getOdooLeadTagAllowedValues(context)).resolves.toEqual([
      expect.objectContaining({ value: 1 }),
    ]);
    expect(recordCalls()[1]).toMatchObject({
      url: 'http://127.0.0.1:8169/json/2/crm.tag/search_read',
      headers: { 'X-Odoo-Database': 'kestrel' },
    });
  });

  it('report a missing option of an action as an Odoo error', async () => {
    if (!('api_function' in GetOdooLead)) {
      throw new Error('api_function not found in action');
    }
    await expect(
      GetOdooLead.api_function({ lead_id: 5 }, undefined, {
        conn_opts: { base_url: 'erp.example.com' },
      } as any)
    ).rejects.toThrow(/needs the "api_key" option/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
