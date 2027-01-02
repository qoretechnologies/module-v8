// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { sendWritesOnce } from '../apps/quickbooks/helpers/send-write';
import { inventedConnection } from './helpers/invented-values';
import { IScenario, StandInService, TOutcome } from './helpers/stand-in-service';

const TEXT =
  "The service didn't confirm the request. It may have been carried out: check before you send it again.";
const QUICKBOOKS = 'sandbox-quickbooks.api.intuit.com';
const AIRTABLE = 'api.airtable.com';
const TYPEFORM = 'api.typeform.com';
const HOSTS: Record<string, string> = {
  quickbooks: QUICKBOOKS,
  airtable: AIRTABLE,
  typeform: TYPEFORM,
};
const RECORD = { base_id: 'b', table_id: 't' };

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());
beforeEach(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(() => undefined);
  }
  // the waiting time of Airtable's library before it sends a refused request again
  jest.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => jest.restoreAllMocks());

const ENTITY = { Id: '7', SyncToken: '0' };
const answer = () => ({
  Customer: ENTITY,
  Invoice: ENTITY,
  // QuickBooks gives each result the bId of its item in the request
  BatchItemResponse: [{ bId: 'create_0', Customer: ENTITY }],
  id: 'r',
  fields: { name: 'n' },
  // Airtable's answer to a deletion
  deleted: true,
});
const context = (opts: any) => ({
  conn_opts: { ...inventedConnection, realm_id: '1', instance_type: 'sandbox-quickbooks' },
  opts,
  data: opts,
});
const getApp = (app: string) => require(`../apps/${app}`).default('en');
type TCall = [app: string, action: string, opts: Record<string, any>];
const run = (app: string, action: string, opts: Record<string, any>, scenario: IScenario) => {
  const { actions } = getApp(app);
  const code = () => {
    if (action === '(create records)') {
      return getApp(app).create_records(context(opts), { DisplayName: ['n'] }, opts);
    }
    if (action.startsWith('(webhook')) {
      const trigger = actions.find((item: any) => item.webhook_register);

      return action === '(webhook start)'
        ? trigger.webhook_register(context(opts), 'https://hook.example.com/x')
        : trigger.webhook_deregister(context(opts), 'https://hook.example.com/x', {
            webhook: { tag: 'tag' },
          });
    }

    return actions
      .find((item: any) => item.action === action)
      .api_function(opts, {}, context(opts));
  };

  return service.run({ answer, ...scenario }, code);
};
/** The number and the date of a request at QuickBooks and the name of a webhook are new ones each time.  Airtable's
 * library ends an address without a query with "?", which has no meaning
 */
const known = (keys: string[]) =>
  keys.map((key) =>
    key
      .replace(/requestid=[0-9a-f-]{36}/, 'requestid=*')
      .replace(/"date":"[^"]+"/, '"date":"*"')
      .replace(/qore-webhook-\d+/, 'qore-webhook-*')
      .replace(/^(\S+ [^ ?]+)\?(?= )/, '$1')
  );

const COMPANY = '/v3/company/1';
/** The calls, and the request of each that writes, which is the one that the library sent */
const WRITES: Array<[...TCall, request: string]> = [
  [
    'quickbooks',
    'create_customer',
    { display_name: 'n' },
    `POST ${COMPANY}/customer?requestid=* {"DisplayName":"n"}`,
  ],
  [
    'quickbooks',
    'void_transaction',
    { transaction_type: 'Invoice', transaction_id: '7' },
    // the library reads the transaction and sends all of it
    `POST ${COMPANY}/invoice?operation=void&requestid=* ${JSON.stringify({
      ...answer(),
      specialHeaders: {
        intuitTid: null,
        server: null,
        qboVersion: null,
        expires: null,
        date: '*',
      },
    })}`,
  ],
  [
    'quickbooks',
    '(create records)',
    { table: 'Customer' },
    `POST ${COMPANY}/batch?requestid=* ${JSON.stringify({
      BatchItemRequest: [{ bId: 'create_0', operation: 'create', Customer: { DisplayName: 'n' } }],
    })}`,
  ],
  ['airtable', 'create_record', { ...RECORD, name: 'n' }, 'POST /v0/b/t/ {"fields":{"name":"n"}}'],
  ['airtable', 'delete_record', { ...RECORD, record_id: 'r' }, 'DELETE /v0/b/t/r '],
  ['typeform', 'create_form', { title: 't' }, 'POST /forms {"title":"t"}'],
  ['typeform', 'delete_form', { form_id: 'f' }, 'DELETE /forms/f '],
  [
    'typeform',
    'create_image',
    { file_name: 'n', url: 'https://a.example.com/i' },
    'POST /images {"file_name":"n","url":"https://a.example.com/i"}',
  ],
  ['typeform', 'delete_image', { image_id: 'i' }, 'DELETE /images/i '],
  [
    'typeform',
    '(webhook start)',
    { form_id: 'f' },
    'PUT /forms/f/webhooks/qore-webhook-* {"url":"https://hook.example.com/x","enabled":true}',
  ],
  ['typeform', '(webhook end)', { form_id: 'f' }, 'DELETE /forms/f/webhooks/tag '],
];

describe.each(WRITES)('%s %s', (app, action, opts, request) => {
  const host = HOSTS[app];
  const start = (outcome: TOutcome, location = '/other', after: TOutcome = 200) =>
    run(app, action, opts, {
      headers: { location },
      write: (count) => (count === 1 ? outcome : after),
    });
  const names = (hosts: Array<string | undefined>) => hosts.map((one) => one?.replace(':443', ''));

  it('sends the request of the library once', async () => {
    const { writes, hosts, error } = await start(200);
    expect(error).toBeUndefined();
    expect(known(writes)).toEqual([request]);
    expect(new Set(names(hosts))).toEqual(new Set([host]));
  });

  it.each([301, 302, 303, 307, 308])(
    'answered with %i to another host: nothing is sent there',
    async (status) => {
      for (const location of [
        'https://service.example.com/x',
        '//service.example.com/x',
        `http://${host}/x`,
        `https://${host}:8443/x`,
      ]) {
        const { writes, hosts, error } = await start(status, location);
        expect(new Set(names(hosts))).toEqual(new Set([host]));
        expect(writes).toHaveLength(1);
        expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
        expect(error?.message).not.toContain('example.com');
      }
    }
  );

  it.each([307, 308])('answered with %i to the same host: follows it', async (status) => {
    const { writes, hosts, error } = await start(status);
    expect(error).toBeUndefined();
    expect(writes).toHaveLength(2);
    expect(writes[1].replace('/other', '')).toBe(writes[0].replace(/ \S+/, ' '));
    expect(new Set(names(hosts))).toEqual(new Set([host]));
  });

  it('ends after five redirects', async () => {
    const { writes, error } = await start(307, '/other', 307);
    expect(writes).toHaveLength(6);
    expect(error?.message).toContain(`${TEXT} (HTTP status 307)`);
  });

  it.each<[TOutcome, string]>([
    [500, 'HTTP status 500'],
    [503, 'HTTP status 503'],
    ['close', 'no answer'],
    ['break', "the answer can't be read"],
    ['garble', "the answer can't be read"],
    ['empty', "the answer can't be read"],
  ])('sent once and unconfirmed after %s', async (outcome, cause) => {
    const { writes, error } = await start(outcome);
    expect(writes).toHaveLength(1);
    expect(error?.message).toContain(`${TEXT} (${cause})`);
  });

  it.each([400, 403, 404])('keeps the error of a refusal: %i', async (status) => {
    const { writes, error } = await start(status);
    expect(writes).toHaveLength(1);
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });

  it('is sent again after 429 only by the library that did so', async () => {
    const { writes, error } = await start(429);
    expect(writes).toHaveLength(app === 'airtable' ? 2 : 1);
    expect(error === undefined).toBe(app === 'airtable');
  });

  it('is not unconfirmed if nothing listens, or if the host refuses the request', async () => {
    for (const outcome of ['refuse', 'deny'] as const) {
      const { writes, error } = await start(outcome);
      expect(writes).toHaveLength(1);
      expect(error).toBeDefined();
      expect(error?.message).not.toContain(TEXT);
    }
  });
});

it.each<[...TCall, unknown, string]>([
  [
    'quickbooks',
    'create_customer',
    { display_name: 'n' },
    { Fault: { type: 'ValidationFault', Error: [{ Message: 'm', Detail: 'the name exists' }] } },
    'Failed to create customer: the name exists',
  ],
  [
    'airtable',
    'create_record',
    { ...RECORD, name: 'n' },
    { error: { type: 'INVALID_REQUEST', message: 'no such field' } },
    'Failed to create record: no such field',
  ],
  [
    'typeform',
    'create_form',
    { title: 't' },
    {
      code: 'VALIDATION_ERROR',
      description: 'not valid',
      details: [{ field: '/title', code: 'c', description: 'd', in: 'body' }],
    },
    'Failed to create form: Error: not valid, Details: Field: /title, Code: c, Description: d, In: body',
  ],
])('%s %s gives the reason of a refusal', async (app, action, opts, body, text) => {
  const { error } = await run(app, action, opts, { write: () => 422, answer: () => body });
  expect(error?.message).toBe(text);
});

it.each<TCall>([
  ['quickbooks', 'create_customer', { display_name: 'n' }],
  ['airtable', 'create_record', { ...RECORD, name: 'n' }],
  ['airtable', 'delete_record', { ...RECORD, record_id: 'r' }],
])('%s %s: a success without data is unconfirmed', async (...call) => {
  for (const outcome of ['bare 202', 'bare 204'] as const) {
    const { writes, error } = await run(...call, { write: () => outcome });
    expect(writes).toHaveLength(1);
    expect(error?.message).toContain(`${TEXT} (the answer can't be read)`);
  }
});

it.each<TCall>([
  ['quickbooks', 'create_customer', { display_name: 'n' }],
  ['airtable', 'create_record', { ...RECORD, name: 'n' }],
  ['typeform', 'create_form', { title: 't' }],
])('%s %s: an answer that ends too early is unconfirmed, whatever its type', async (...call) => {
  const send = jest.spyOn(global, 'fetch').mockImplementation(
    async () =>
      new Response(new ReadableStream({ start: (body) => body.error(new Error('reset')) }), {
        headers: { 'content-type': 'text/html' },
      })
  );
  const { error } = await run(...call, {});
  expect(send).toHaveBeenCalledTimes(1);
  expect(error?.message).toContain(`${TEXT} (the answer can't be read)`);
});

describe.each<TCall>([
  ['quickbooks', 'create_customer', { display_name: 'n' }],
  ['airtable', 'create_record', { ...RECORD, name: 'n' }],
  ['typeform', 'create_form', { title: 't' }],
  ['typeform', 'delete_form', { form_id: 'f' }],
])('%s %s, answered with a text that is not JSON', (...call) => {
  const PAGE = '<html><body>the page of a proxy</body></html>';
  const get = async (status: number, body: string | null) => {
    const send = jest
      .spyOn(global, 'fetch')
      .mockImplementation(
        async () => new Response(body, { status, headers: { 'content-type': 'text/html' } })
      );
    const { result, error } = await run(...call, {});
    expect(send).toHaveBeenCalledTimes(1);

    return { result, error };
  };

  it.each([200, 201, 202])('a success is unconfirmed: %i', async (status) => {
    const { error } = await get(status, PAGE);
    expect(error?.message).toContain(`${TEXT} (the answer can't be read)`);
    expect(error?.message).not.toContain('proxy');
  });

  it.each([400, 403])('a refusal is one: %i', async (status) => {
    const { error } = await get(status, PAGE);
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });
});

it.each<[string, Record<string, any>, number, string | null]>([
  ['create_form', { title: 't' }, 200, ''],
  ['create_form', { title: 't' }, 200, ' \n'],
  ['delete_form', { form_id: 'f' }, 200, ''],
  ['delete_form', { form_id: 'f' }, 204, null],
])(
  'Typeform %s %j: the status %i with the text %j is a success',
  async (action, opts, status, body) => {
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(body, { status }));
    const { error } = await run('typeform', action, opts, {});
    expect(error).toBeUndefined();
  }
);

it('QuickBooks: the choice to allow a document number twice is sent in the address, as by the library', async () => {
  const send = jest
    .spyOn(global, 'fetch')
    .mockImplementation(async () => new Response(JSON.stringify(answer()), { status: 200 }));
  const client: any = sendWritesOnce({
    request: () => Promise.reject(new Error('sent by the library')),
    config: { useProduction: false },
    realmID: '1',
    getTokenWithRefresh: async () => ({ access_token: 'invented' }),
  } as any);
  await client.request('post', { url: '/invoice' }, { DocNumber: '5', allowDuplicateDocNum: true });
  expect(send).toHaveBeenCalledTimes(1);
  const [address, init] = send.mock.calls[0];
  expect(new URL(String(address)).searchParams.get('include')).toBe('allowduplicatedocnum');
  expect(JSON.parse(String(init?.body))).toEqual({ DocNumber: '5' });
});

it('Typeform: an answer without a body is a success', async () => {
  const { result, error } = await run(
    'typeform',
    'delete_form',
    { form_id: 'f' },
    { write: () => 'bare 204' }
  );
  expect(error).toBeUndefined();
  expect(result).toBe('');
});

it.each<TCall>([
  ['quickbooks', 'get_customer', { id: '7' }],
  ['airtable', 'get_record', { ...RECORD, record_id: 'r' }],
  ['typeform', 'get_form', { form_id: 'f' }],
])('%s %s, which only reads, follows a redirect to another host as before', async (...call) => {
  for (const status of [301, 302, 303, 307, 308]) {
    const { hosts, error } = await run(...call, {
      headers: { location: 'https://service.example.com/x' },
      read: (count) => (count === 1 ? status : 200),
    });
    expect(error).toBeUndefined();
    expect(hosts.map((one) => one?.replace(':443', ''))).toEqual([
      HOSTS[call[0]],
      'service.example.com',
    ]);
  }
});
