// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  checkAnswer,
  getUnconfirmedError,
  sendWriteOnce,
  stopIfUnconfirmed,
  UnconfirmedRequestError,
  wasNeverSent,
} from '../global/helpers/unconfirmed-request';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { createSQSClient } from '../apps/amazon-sqs/helpers/constants';
import { inventedConnection } from './helpers/invented-values';
import { writeOnce } from '../global/helpers/aws-write-once';
import { answerOf } from './helpers/writing-calls';
import { CLOSED_PORT, IScenario, StandInService, TOutcome } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());
beforeEach(() => {
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(() => undefined);
  }
});
afterEach(() => jest.restoreAllMocks());

const TEXT =
  "The service didn't confirm the request. It may have been carried out: check before you send it again.";
const NOW = { 'retry-after': '0', etag: 'E1' };

/** Actions whose app does not offer them, by the file that has them */
const NOT_OFFERED: Record<string, string> = {
  update_form_publish_settings: 'update-form-publish-settings.action',
};

const run = (app: string, action: string, opts: Record<string, any>, scenario: IScenario) => {
  const found = NOT_OFFERED[action]
    ? require(`../apps/${app}/actions/${NOT_OFFERED[action]}`).default
    : require(`../apps/${app}`)
        .default('en')
        .actions.find((item: any) => item.action === action);

  return service.run({ headers: NOW, answer: answerOf(app), ...scenario }, () =>
    found.api_function
      ? found.api_function(opts, {}, { conn_opts: inventedConnection, opts })
      : found.get_example_event_data({ conn_opts: inventedConnection, opts })
  );
};

const queue = 'https://sqs.eu-west-1.amazonaws.com/1/q';
const topic = 'arn:aws:sns:eu-west-1:1:t';
const mail = {
  from_email: 'a@example.com',
  to_emails: 'b@example.com',
  subject: 's',
  body_text: 't',
};
const MEETING = { meetingSource: 'personal', meetingId: 'm' };
const MAIL_OF_GRAPH = {
  subject: 's',
  body: 'b',
  bodyContentType: 'Text',
  toRecipients: ['a@example.com'],
};
const FILE = { name: 'n.txt', content: 'Yg==', mime_type: 'text/plain' };
const FROM_TEMPLATE = {
  template_id: 'd',
  new_document_name: 'n',
  replacements: [{ placeholder: 'p', replacement_text: 'r' }],
  remove_unused_fields: true,
};
const EVENT_OF_GRAPH = {
  calendarId: 'c',
  start: '2026-01-01T10:00:00Z',
  timezone: 'UTC',
  title: 't',
};
const entry = { space_id: 's', environment_id: 'master', entry_id: 'e' };

const item = { sys: { id: 'e', version: 1, publishedVersion: 1 }, fields: {} };
const contentful = (_method: string, url: string) =>
  /locales/.test(url)
    ? { items: [{ code: 'en-US', default: true }] }
    : /content_types/.test(url)
      ? { ...item, name: 'n', fields: [{ id: 'f', name: 'f', type: 'Symbol' }] }
      : item;

type TCall = [app: string, action: string, opts: Record<string, any>];

const WRITES: TCall[] = [
  ['outlook', 'delete-event', { calendarId: 'c', eventId: 'e' }],
  ['teams', 'send-chat-message', { chatId: 'c', message: 'm', contentType: 'text' }],
  ['active-directory', 'delete_group', { group_id: 'g' }],
  ['amazon-ses', 'send_email', mail],
  ['amazon-sqs', 'create_message', { queue_url: queue, message_body: 'b' }],
  ['amazon-sns', 'create_message', { topic_arn: topic, message: 'm' }],
  ['amazon-lambda', 'invoke_function', { function_name: 'f' }],
  ['amazon-ec2', 'reboot_instance', { instance_ids: ['i-1'] }],
  ['amazon-cloudwatch', 'enable_alarm_actions', { alarm_names: ['a'] }],
  ['amazon-cloudfront', 'update_distribution_status', { distribution_id: 'd', enabled: false }],
  ['webflow', 'mark_order_status', { site: 's', order: 'o', status: 'refunded' }],
  ['contentful', 'archive_entry', entry],
  ['claude', 'send_message', { model: 'm', message: 'm' }],
];

describe.each(WRITES)('%s %s', (app, action, opts) => {
  it.each<[TOutcome, string]>([
    [500, 'HTTP status 500'],
    [502, 'HTTP status 502'],
    [503, 'HTTP status 503'],
    [504, 'HTTP status 504'],
    [408, 'HTTP status 408'],
    ['close', 'no answer'],
  ])('sends the request once and says that it is unconfirmed after %s', async (outcome, cause) => {
    const { writes, error } = await run(app, action, opts, { write: () => outcome });
    expect(writes).toHaveLength(1);
    expect(error?.message).toContain(`${TEXT} (${cause})`);
    expect(error?.message).not.toMatch(/example\.com|amazonaws|invented-login|127\.0\.0\.1/);
  });

  it('sends the request again after 429, and once more only', async () => {
    const { writes, error } = await run(app, action, opts, {
      write: (count) => (count === 1 ? 429 : 503),
    });
    expect(writes).toHaveLength(2);
    expect(writes[1]).toBe(writes[0]);
    expect(error?.message).toContain(TEXT);
  });

  it('keeps the error of a refused request', async () => {
    const { writes, error } = await run(app, action, opts, { write: () => 403 });
    expect(writes).toHaveLength(1);
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });
});

describe('a request whose connection is never opened', () => {
  it.each<[...TCall, number]>([
    ['amazon-ses', 'send_email', mail, 3],
    ['contentful', 'archive_entry', entry, 6],
  ])(
    'is sent again by %s, as the service cannot have it',
    async (app, action, opts, times) => {
      const { writes, error } = await run(app, action, opts, { write: () => 'refuse' });
      expect(writes).toHaveLength(times);
      expect(error?.message).not.toContain(TEXT);
    },
    60000
  );

  it('is followed by one request that reaches the service', async () => {
    const { writes, error } = await run('amazon-ses', 'send_email', mail, {
      write: (count) => (count === 1 ? 'refuse' : 503),
    });
    expect(writes[0]).toBe('refused');
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(TEXT);
  });
});

describe("a request that the host of a tenant's program refuses", () => {
  it.each(WRITES)('%s %s: once, and the action gives the reason', async (app, action, opts) => {
    const { writes, error } = await run(app, action, opts, { write: () => 'deny' });
    expect(writes).toHaveLength(1);
    expect(error?.message).toContain("the host's egress policy refused the request");
    expect(error?.message).not.toContain(TEXT);
  });
});

describe('an error of the library itself, before it sends anything, is kept', () => {
  it.each([21334, 22000, 32000, 64000])('Claude refuses %i tokens', async (max_tokens) => {
    const { writes, error } = await run(
      'claude',
      'send_message',
      { model: 'm', message: 'm', max_tokens },
      {}
    );
    expect(writes).toHaveLength(0);
    expect(error?.message).toContain('Streaming is required');
    expect(error?.message).not.toContain(TEXT);
  });

  it.each([1000, 21000, 21333])('Claude sends a request with %i tokens', async (max_tokens) => {
    const { writes, error } = await run(
      'claude',
      'send_message',
      { model: 'm', message: 'm', max_tokens },
      {}
    );
    expect(writes).toHaveLength(1);
    expect(error).toBeUndefined();
  });

  it('Webflow refuses a field that has a BigInt', async () => {
    const { writes, error } = await run(
      'webflow',
      'create_item',
      { collection: 'c', name: 'n', slug: 's', size: BigInt(2) ** BigInt(60) },
      {}
    );
    expect(writes).toHaveLength(0);
    expect(error?.message).toContain('BigInt');
    expect(error?.message).not.toContain(TEXT);
  });

  it.each([new TypeError('of a check'), new Error('of a check')])(
    'sendWriteOnce() gives the caller a %s of the function',
    async (error) => {
      const send = jest.fn().mockRejectedValue(error);
      await expect(sendWriteOnce(send, () => ({}))).rejects.toBe(error);
      expect(send).toHaveBeenCalledTimes(1);
    }
  );

  it.each(WRITES)('%s %s with a login that no header can have', async (app, action, opts) => {
    const text = 'a\u2026';
    const conn_opts = {
      ...inventedConnection,
      token: text,
      access_key_id: text,
      secret_access_key: text,
    };
    const found = require(`../apps/${app}`)
      .default('en')
      .actions.find((item: any) => item.action === action);
    const { writes, error } = await service.run({ headers: NOW, answer: answerOf(app) }, () =>
      found.api_function(opts, {}, { conn_opts, opts })
    );
    expect(writes).toHaveLength(0);
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });
});

/** A writing action for each client whose transport tells if a request was sent */
const CLIENTS: TCall[] = [
  ...WRITES.filter(([app]) =>
    ['outlook', 'teams', 'active-directory', 'claude', 'contentful'].includes(app)
  ),
  ['google-tasks', 'delete_task', { taskList: '7', task: '7' }],
  ['google-contacts', 'create_group', { name: 'n' }],
];

const GRAPH_APPS = ['outlook', 'teams', 'active-directory'];
const GRAPH_ADDRESS = 'https://graph.microsoft.com/v1.0/other';

describe.each(CLIENTS)('%s %s, answered with a redirect', (app, action, opts) => {
  const graph = GRAPH_APPS.includes(app);
  const sameHost = graph ? GRAPH_ADDRESS : '/other';

  it.each<[string, string]>([
    ['a relative address', '/other'],
    ['an invalid address', 'http://['],
    ['an address of another protocol', 'ftp://127.0.0.1/x'],
    ['an address where nothing listens', `http://127.0.0.1:${CLOSED_PORT}/x`],
  ])('to %s: the service had the request', async (_, location) => {
    for (const status of [301, 302, 303, 307, 308]) {
      const { reads, writes, error } = await run(app, action, opts, {
        headers: { ...NOW, location },
        write: (count) => (count === 1 ? status : 200),
      });
      // Microsoft's library does not resolve a relative address
      const confirmed = location === '/other' && !graph;
      expect([status, reads.length + writes.length]).toEqual([status, confirmed ? 2 : 1]);
      expect([status, !!error?.message.includes(TEXT)]).toEqual([status, !confirmed]);
      if (location !== '/other') {
        // Contentful's library ends at an invalid address by itself
        const own = app === 'contentful' && location === 'http://[';
        const detail = own ? 'no answer after a redirect' : `HTTP status ${status}`;
        expect(error?.message).toContain(`${TEXT} (${detail})`);
      }
    }
  });

  it('to another host: nothing is sent there', async () => {
    const host =
      {
        claude: 'api.anthropic.com',
        contentful: 'api.contentful.com',
        'google-tasks': 'tasks.googleapis.com',
        'google-contacts': 'people.googleapis.com',
      }[app] ?? 'graph.microsoft.com';
    for (const location of [
      'https://service.example.com/x',
      '//service.example.com/x',
      `http://${host}/x`,
      `https://${host}:8443/x`,
      `https://${host}.example.com/x`,
      `https://a:b@${host}/x`,
    ]) {
      for (const status of [301, 302, 303, 307, 308]) {
        const { hosts, error } = await run(app, action, opts, {
          headers: { ...NOW, location },
          write: (count) => (count === 1 ? status : 200),
        });
        expect([location, status, hosts.length]).toEqual([location, status, 1]);
        expect(hosts[0]?.replace(':443', '')).toBe(host);
        expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
        expect(error?.message).not.toContain('example.com');
      }
    }
  });

  it('to an address that names another host only if it is read by itself: nothing is sent there', async () => {
    for (const location of [
      'https:service.example.com/x',
      'https:/service.example.com/x',
      'HTTPS:service.example.com/x',
      'https:\\service.example.com/x',
      'https:\\\\service.example.com/x',
      'https:/\tservice.example.com/x',
      'https:service.example.com/x?u=https://a.example.com',
      '/x?u=https://service.example.com',
      'x?u=https://service.example.com',
    ]) {
      for (const status of [301, 302, 303, 307, 308]) {
        const { hosts, error } = await run(app, action, opts, {
          headers: { ...NOW, location },
          write: (count) => (count === 1 ? status : 200),
        });
        expect([location, status, hosts.filter((host) => host !== hosts[0])]).toEqual([
          location,
          status,
          [],
        ]);
        expect(error?.message ?? '').not.toContain('example.com');
        if (graph) {
          // Microsoft's library does not resolve an address
          expect([location, status, hosts.length]).toEqual([location, status, 1]);
          expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
        }
      }
    }
  });

  it('again and again: it ends after five redirects', async () => {
    const { writes, error } = await run(app, action, opts, {
      headers: { ...NOW, location: sameHost },
      write: (count) => (count === 1 ? 307 : 308),
    });
    expect(writes).toHaveLength(6);
    expect(error?.message).toContain(TEXT);
  });

  it('and then refused by the host of the program: the error has both', async () => {
    const { writes, error } = await run(app, action, opts, {
      headers: { ...NOW, location: sameHost },
      write: (count) => (count === 1 ? 307 : 'deny'),
    });
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(TEXT);
    expect(error?.message).toContain("the host's egress policy refused the request");
  });

  it('and then nothing listens at the same host: the service had the request', async () => {
    const { writes, error } = await run(app, action, opts, {
      headers: { ...NOW, location: sameHost },
      write: (count) => (count === 1 ? 307 : 'refuse'),
    });
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(TEXT);
  });

  it('is not sent if nothing listens at the first address', async () => {
    const { writes, error } = await run(app, action, opts, { write: () => 'refuse' });
    expect(writes.every((write) => write === 'refused')).toBe(true);
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });

  it('is not sent if the service refused it and cannot be reached for the next attempt', async () => {
    const { writes, error } = await run(app, action, opts, {
      write: (count) => (count === 1 ? 429 : 'refuse'),
    });
    // Google's library does not repeat a POST request
    expect(writes.length > 1).toBe(app !== 'google-contacts');
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });
});

it('a redirect that Webflow follows, and that the host then refuses, is unconfirmed', async () => {
  const opts = { site: 's', order: 'o', status: 'refunded' };
  const original = global.fetch;
  try {
    // the host follows redirects for fetch(), so that only its text tells of one
    global.fetch = () =>
      Promise.reject(
        new Error('TS-TENANT-EGRESS-DENIED: the server redirected the request to another origin')
      );
    const { error } = await run('webflow', 'mark_order_status', opts, {});
    expect(error?.message).toContain(`${TEXT} (redirect refused: TS-TENANT-EGRESS-DENIED`);
  } finally {
    global.fetch = original;
  }
});

describe('an answer that is empty', () => {
  const calls = WRITES.filter(([app]) =>
    ['outlook', 'teams', 'active-directory', 'claude'].includes(app)
  );

  it.each(calls)('%s %s: unconfirmed if it should be JSON', async (app, action, opts) => {
    for (const outcome of ['empty', 'length 0', 205] as TOutcome[]) {
      const { writes, error } = await run(app, action, opts, { write: () => outcome });
      expect(writes).toHaveLength(1);
      expect([outcome, error?.message]).toEqual([
        outcome,
        expect.stringContaining(`${TEXT} (the answer can't be read)`),
      ]);
    }
  });

  // the answers of the others have a value that the action needs
  it.each(calls.filter(([app]) => ['outlook', 'active-directory'].includes(app)))(
    '%s %s: a result with the status 204',
    async (app, action, opts) => {
      const { writes, error } = await run(app, action, opts, { write: () => 204 });
      expect(writes).toHaveLength(1);
      expect(error).toBeUndefined();
    }
  );

  // Microsoft Graph answers a deletion with 204, and a message to send with 202
  it.each<[...TCall, TOutcome]>([
    ['teams', 'delete-meeting', MEETING, 204],
    ['teams', 'delete-meeting', MEETING, 'bare 204'],
    ['outlook', 'delete-event', { calendarId: 'c', eventId: 'e' }, 'bare 204'],
    ['active-directory', 'delete_group', { group_id: 'g' }, 'bare 204'],
    ['outlook', 'send-email', MAIL_OF_GRAPH, 'bare 202'],
  ])('%s %s: %j is a success after %s', async (app, action, opts, outcome) => {
    const { writes, error, result } = await run(app, action, opts, { write: () => outcome });
    expect(writes).toHaveLength(1);
    expect(error).toBeUndefined();
    expect(result).toMatchObject({ success: true });
    expect(JSON.stringify(result)).not.toContain(TEXT);
  });
});

describe('checkAnswer()', () => {
  const check = (body: string | null, type: string | undefined, status = 200) =>
    checkAnswer(
      new Response(body, { status, headers: type === undefined ? {} : { 'content-type': type } })
    );

  it.each<[string | null, string | undefined, number]>([
    ['{"a":1}', 'application/json', 200],
    ['{"a":1}', 'application/json; charset=utf-8', 201],
    ['{"a":1}\n{"a":2}\n', 'application/x-ndjson', 200],
    ['{"a":1}\n{"a":2}\n', 'application/jsonl', 200],
    ['\u001e{"a":1}\n', 'application/json-seq', 200],
    ['', 'text/plain', 200],
    ['', undefined, 202],
    [null, 'application/json', 204],
    // a clear answer, whose error is made by the library
    [null, 'application/json', 304],
    ['', 'application/json', 404],
  ])('takes %j with the type %s and the status %i', async (body, type, status) => {
    await expect(check(body, type, status)).resolves.toBeUndefined();
  });

  it.each<[string | null, string, number]>([
    ['', 'application/json', 200],
    ['', 'application/json', 201],
    ['', 'application/json', 202],
    [null, 'application/json', 205],
    ['{"a":', 'application/json', 200],
    ['{"a":', 'Application/JSON ; charset=utf-8', 200],
    ['{"a":', 'application/problem+json', 200],
    [null, 'text/html', 307],
  ])('does not take %j with the type %s and the status %i', async (body, type, status) => {
    await expect(check(body, type, status)).rejects.toThrow(TEXT);
  });

  it('allows an empty 201 application/json answer only when allowEmptyOk is set, and still rejects invalid JSON', async () => {
    const emptyJson = new Response('', {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
    await expect(checkAnswer(emptyJson, false, true)).resolves.toBeUndefined();
    const brokenJson = new Response('{"a":', {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
    await expect(checkAnswer(brokenJson, false, true)).rejects.toThrow(TEXT);
  });
});

describe('an answer that is not JSON', () => {
  const page = { errorPage: '<p>no</p>' };

  it.each(WRITES.filter(([app]) => app !== 'webflow'))(
    '%s %s: a refusal is one, whatever its body is',
    async (app, action, opts) => {
      for (const status of [401, 403, 404, 422]) {
        const { writes, error } = await run(app, action, opts, { ...page, write: () => status });
        expect(writes).toHaveLength(1);
        expect(error).toBeDefined();
        expect(error?.message).not.toContain(TEXT);
      }
      const { writes, error } = await run(app, action, opts, { ...page, write: () => 503 });
      expect(writes).toHaveLength(1);
      expect(error?.message).toContain(`${TEXT} (HTTP status 503)`);
    }
  );

  // the library gives no status with its error in these cases
  it.each<[number, string | undefined]>([
    [401, "the answer can't be read"],
    [404, "the answer can't be read"],
    [429, "the answer can't be read"],
    [500, "the answer can't be read"],
    [403, undefined],
    [422, undefined],
    [503, 'HTTP status 503'],
  ])('Webflow, status %i: %s', async (status, detail) => {
    const opts = { site: 's', order: 'o', status: 'refunded' };
    const { writes, error } = await run('webflow', 'mark_order_status', opts, {
      ...page,
      write: () => status,
    });
    expect(writes).toHaveLength(1);
    if (detail) {
      expect(error?.message).toContain(`${TEXT} (${detail})`);
    } else {
      expect(error?.message).toContain(`${status}`);
      expect(error?.message).not.toContain(TEXT);
    }
  });

  // the libraries of Amazon and of Contentful read the body in their own way
  it.each(WRITES.filter(([app]) => !/^(amazon|contentful)/.test(app)))(
    '%s %s: unconfirmed if an answer 200 breaks off or is broken JSON',
    async (app, action, opts) => {
      for (const outcome of ['break', 'garble'] as TOutcome[]) {
        const { writes, error } = await run(app, action, opts, { write: () => outcome });
        expect(writes).toHaveLength(1);
        expect(error?.message).toContain(TEXT);
      }
    }
  );
});

it.each<[...TCall, string]>([
  ['outlook', 'list-contacts', {}, 'https://graph.microsoft.com/v1.0/other'],
  ['outlook', 'list-contacts', {}, 'https://service.example.com/other'],
  ['contentful', 'get_content_type', { ...entry, content_type_id: 'c' }, '/other'],
  [
    'contentful',
    'get_content_type',
    { ...entry, content_type_id: 'c' },
    'https://service.example.com/other',
  ],
  ['claude', 'list_models', {}, '/other'],
  ['patreon', 'list_campaigns', {}, '/other'],
  ['webflow', 'get_order', { site: 's', order: 'o' }, '/other'],
  ['google-sheets', 'search_worksheets', { spreadsheet_id: 's' }, '/other'],
])('%s %s, which only reads, follows a redirect', async (app, action, opts, location) => {
  const { reads, error } = await run(app, action, opts, {
    headers: { ...NOW, location },
    // what the actions take from the answer
    answer: () => ({
      ...(answerOf(app)('GET', '/other') as any),
      ...item,
      fields: [],
      value: [],
      data: [],
    }),
    read: (count) => (count === 1 ? 302 : 200),
  });
  expect(error).toBeUndefined();
  expect(reads[1]).toMatch(/^GET .*\/other/);
});

/** if the last request after this redirect is still the one that writes; Microsoft's library keeps POST after 302 */
const REFUSED_AFTER: Array<[...TCall, string, Array<[number, boolean]>]> = [
  [
    ...(['outlook', 'delete-event', { calendarId: 'c', eventId: 'e' }] as TCall),
    'https://graph.microsoft.com/v1.0/other',
    [
      [302, true],
      [307, true],
    ],
  ],
  [
    ...([
      'teams',
      'send-chat-message',
      { chatId: 'c', message: 'm', contentType: 'text' },
    ] as TCall),
    'https://graph.microsoft.com/v1.0/other',
    [
      [302, true],
      [307, true],
    ],
  ],
  [
    ...([
      'contentful',
      'create_entry',
      { ...entry, content_type_id: 'c', fields: { a: 'x' } },
    ] as TCall),
    '/other',
    [
      [302, false],
      [303, false],
      [307, true],
    ],
  ],
  [
    ...(['claude', 'send_message', { model: 'm', message: 'm' }] as TCall),
    '/other',
    [
      [302, false],
      [303, false],
      [307, true],
    ],
  ],
];

it.each(REFUSED_AFTER)(
  '%s %s, redirected and then refused: the last request decides what that says of the write',
  async (app, action, opts, location, redirects) => {
    const answer = app === 'contentful' ? contentful : answerOf(app);
    // the app of Contentful asks for the default language of the environment before each entry
    const lookups = app === 'contentful' ? 1 : 0;
    for (const [status, stillWrites] of redirects) {
      for (const then of [400, 401, 403, 404, 429, 500, 503]) {
        const { reads, writes, error } = await run(app, action, opts, {
          headers: { ...NOW, location },
          answer,
          write: (count) => (count === 1 ? status : then),
          read: (count) => (count <= lookups ? 200 : then),
        });
        const confirmed = stillWrites && then < 500;
        expect([status, then, writes.length, reads.length]).toEqual([
          status,
          then,
          stillWrites ? 2 : 1,
          lookups + (stillWrites ? 0 : 1),
        ]);
        expect(reads.slice(0, lookups).every((read) => /\/locales/.test(read))).toBe(true);
        expect([status, then, !!error, !!error?.message.includes(TEXT)]).toEqual([
          status,
          then,
          true,
          !confirmed,
        ]);
      }
    }
  }
);

describe('Contentful create_entry', () => {
  const opts = { ...entry, content_type_id: 'c', fields: { a: 'x' } };
  const create = (scenario: IScenario) =>
    run('contentful', 'create_entry', opts, { answer: contentful, ...scenario });

  it('asks for the default language in each call and sends the entry once', async () => {
    for (const _call of [1, 2]) {
      const { reads, writes, error } = await create({});
      expect(error).toBeUndefined();
      expect(reads).toEqual([expect.stringMatching(/^GET .*\/environments\/master\/locales/)]);
      expect(writes).toEqual([expect.stringMatching(/^POST .*"en-US":"x"/)]);
    }
  });

  it.each<[TOutcome]>([['close'], ['break'], [503]])(
    'does not send the entry again if its answer is lost: %s',
    async (outcome) => {
      const { reads, writes, error } = await create({ write: () => outcome });
      expect([reads.length, writes.length]).toEqual([1, 1]);
      expect(error?.message).toContain(TEXT);
    }
  );

  it.each<[TOutcome]>([[401], [404], ['close']])(
    'sends nothing if the default language cannot be read: %s',
    async (outcome) => {
      const { writes, error } = await create({ read: () => outcome });
      expect(writes).toEqual([]);
      expect(error?.message).toContain('Failed to fetch locales');
      expect(error?.message).not.toContain(TEXT);
    }
  );
});

/** One for each method that the apps use, and one for each kind of body */
const GRAPH_WRITES: TCall[] = [
  ['outlook', 'create-event', EVENT_OF_GRAPH],
  ['outlook', 'delete-event', { calendarId: 'c', eventId: 'e' }],
  ['outlook', 'send-email', MAIL_OF_GRAPH],
  ['outlook', 'update-contact', { contactId: 'c', givenName: 'n' }],
  ['teams', 'send-chat-message', { chatId: 'c', message: 'm', contentType: 'text' }],
  ['active-directory', 'update_group', { group_id: 'g', description: 'd' }],
];

it.each(GRAPH_WRITES)(
  '%s %s, answered with 303: no other request, as it would go to the first address',
  async (app, action, opts) => {
    for (const location of [GRAPH_ADDRESS, '/other']) {
      const { reads, writes, error } = await run(app, action, opts, {
        headers: { ...NOW, location },
        answer: () => ({ id: 'old', value: [{ id: 'old' }] }),
        write: () => 303,
      });
      expect([reads.length, writes.length]).toEqual([0, 1]);
      expect(error?.message).toContain(`${TEXT} (HTTP status 303)`);
    }
  }
);

it('Outlook: a redirect with 303 after one with 307 is the end, too', async () => {
  const { reads, writes, error } = await run('outlook', 'create-event', EVENT_OF_GRAPH, {
    headers: { ...NOW, location: GRAPH_ADDRESS },
    write: (count) => (count === 1 ? 307 : 303),
  });
  expect([reads.length, writes.length]).toEqual([0, 2]);
  expect(error?.message).toContain(`${TEXT} (HTTP status 303)`);
});

it('Contentful: a redirect with 303 and the answer 200 is a success', async () => {
  const { reads, writes, error } = await run('contentful', 'archive_entry', entry, {
    headers: { ...NOW, location: '/other' },
    write: () => 303,
  });
  expect([reads.length, writes.length, error]).toEqual([1, 1, undefined]);
});

it('Webflow: a refusal after a redirect does not say which request was refused', async () => {
  const opts = { site: 's', order: 'o', status: 'refunded' };
  const original = global.fetch;
  try {
    for (const status of [400, 403, 404, 429]) {
      let count = 0;
      global.fetch = () => {
        ++count;
        const answer = new Response('{}', {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
        Object.defineProperty(answer, 'redirected', { value: true });

        return Promise.resolve(answer);
      };
      const { error } = await run('webflow', 'mark_order_status', opts, {});
      expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
      expect(count).toBe(1);
    }
  } finally {
    global.fetch = original;
  }
});

describe('a request that only reads is sent again', () => {
  it.each<TCall>([
    ['outlook', 'list-contacts', {}],
    ['active-directory', 'get_user', { user_id: 'u' }],
    ['webflow', 'get_order', { site: 's', order: 'o' }],
    ['contentful', 'get_content_type', { ...entry, content_type_id: 'c' }],
    ['claude', 'list_models', {}],
    ['teams', 'new-chat-message', { chatId: 'c' }],
    ['amazon-lambda', 'list_functions', {}],
    ['amazon-cloudfront', 'list_distributions', {}],
    ['google-sheets', 'search_worksheets', { spreadsheet_id: 's' }],
    ['patreon', 'list_campaigns', {}],
  ])('%s %s', async (app, action, opts) => {
    const { reads } = await run(app, action, opts, { read: (count) => (count === 1 ? 503 : 200) });
    expect(reads.length).toBeGreaterThan(1);
    expect(reads[1]).toBe(reads[0]);
  });

  it.each<TCall>([
    ['amazon-ses', 'get_send_statistics', {}],
    ['amazon-sqs', 'list_queues', {}],
    ['amazon-sns', 'list_topics', {}],
    ['amazon-ec2', 'describe_regions', {}],
    ['amazon-cloudwatch', 'list_alarms', {}],
  ])('%s %s, which the SDK sends with POST', async (app, action, opts) => {
    const { writes } = await run(app, action, opts, {
      write: (count) => (count === 1 ? 503 : 200),
    });
    expect(writes).toHaveLength(2);
    expect(writes[1]).toBe(writes[0]);
  });
});

it.each<TCall>([
  ['outlook', 'list-contacts', {}],
  ['active-directory', 'get_user', { user_id: 'u' }],
  ['teams', 'new-chat-message', { chatId: 'c' }],
])(
  '%s %s, which only reads, never says that it may have been carried out',
  async (app, action, opts) => {
    const { reads, error, result } = await run(app, action, opts, { read: () => 503 });
    expect(reads.length).toBeGreaterThan(1);
    expect(`${error?.message} ${JSON.stringify(result)}`).not.toContain(TEXT);
  }
);

it.each<TCall>([
  ['outlook', 'list-contacts', {}],
  ['active-directory', 'get_user', { user_id: 'u' }],
  ['teams', 'new-chat-message', { chatId: 'c' }],
])(
  '%s %s, which only reads, is redirected to another host without the login',
  async (app, action, opts) => {
    const names = [
      'https://service.example.com/x',
      'https:service.example.com/x',
      'https:/service.example.com/x',
      'HTTPS:service.example.com/x',
      'https:\\service.example.com/x',
      'https:/\tservice.example.com/x',
      'https:service.example.com/x?u=https://a.example.com',
      'https:service.example.com/x?u=://',
    ];
    for (const location of names) {
      for (const status of [301, 302, 307, 308]) {
        const { hosts, logins } = await run(app, action, opts, {
          headers: { ...NOW, location },
          read: (count) => (count === 1 ? status : 200),
        });
        expect([location, status, hosts, logins]).toEqual([
          location,
          status,
          ['graph.microsoft.com', 'service.example.com'],
          [true, false],
        ]);
      }
    }
    // it stays at the same host
    const { logins } = await run(app, action, opts, {
      headers: { ...NOW, location: GRAPH_ADDRESS },
      read: (count) => (count === 1 ? 307 : 200),
    });
    expect(logins).toEqual([true, true]);
  }
);

it.each([
  ['86400', 60000],
  ['Fri, 31 Dec 2999 23:59:59 GMT', 60000],
  ['7', 7000],
])('waits at most a minute after 429 with "retry-after: %s"', async (retryAfter, expected) => {
  const waits: (number | undefined)[] = [];
  jest.spyOn(global, 'setTimeout').mockImplementation(((next: () => void, delay?: number) => {
    waits.push(delay);
    next();
  }) as any);
  const send = jest.fn().mockRejectedValueOnce(new Error('refused')).mockResolvedValue('sent');
  await expect(sendWriteOnce(send, () => ({ status: 429, retryAfter }))).resolves.toBe('sent');
  expect(waits).toEqual([expected]);
  expect(send).toHaveBeenCalledTimes(2);
});

describe('Amazon', () => {
  const failure = (code: string) => () =>
    `<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>m</Message></Error></ErrorResponse>`;

  it.each<[string, number, number]>([
    ['Throttling', 400, 3],
    ['ThrottlingException', 400, 3],
    ['Throttling', 503, 1],
    ['RequestLimitExceeded', 503, 1],
    ['MessageRejected', 400, 1],
  ])('answers %s with the status %i: %i requests', async (code, status, times) => {
    const { writes } = await run('amazon-ses', 'send_email', mail, {
      write: () => status,
      answer: failure(code),
    });
    expect(writes).toHaveLength(times);
  });

  it('sends a request again once that was refused because of the local clock', async () => {
    const { writes, error } = await run('amazon-ses', 'send_email', mail, {
      write: (count) => (count === 1 ? 403 : 503),
      answer: failure('SignatureDoesNotMatch'),
      headers: { date: new Date(Date.now() + 3600000).toUTCString() },
    });
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(TEXT);
  });

  it.each<[string, TCall, number]>([
    [
      'a FIFO queue with an ID',
      [
        'amazon-sqs',
        'create_message',
        {
          queue_url: `${queue}.fifo`,
          message_body: 'b',
          message_group_id: 'g',
          message_deduplication_id: 'd',
        },
      ],
      3,
    ],
    [
      'a FIFO queue without an ID',
      [
        'amazon-sqs',
        'create_message',
        { queue_url: `${queue}.fifo`, message_body: 'b', message_group_id: 'g' },
      ],
      1,
    ],
    [
      'another queue with an ID',
      [
        'amazon-sqs',
        'create_message',
        { queue_url: queue, message_body: 'b', message_deduplication_id: 'd' },
      ],
      1,
    ],
    [
      'a FIFO topic with an ID',
      [
        'amazon-sns',
        'create_message',
        {
          topic_arn: `${topic}.fifo`,
          message: 'm',
          message_group_id: 'g',
          message_deduplication_id: 'd',
        },
      ],
      3,
    ],
    [
      'a FIFO topic without an ID',
      [
        'amazon-sns',
        'create_message',
        { topic_arn: `${topic}.fifo`, message: 'm', message_group_id: 'g' },
      ],
      1,
    ],
    [
      'another topic with an ID',
      [
        'amazon-sns',
        'create_message',
        { topic_arn: topic, message: 'm', message_deduplication_id: 'd' },
      ],
      1,
    ],
  ])('sends a message to %s', async (_title, [app, action, opts], times) => {
    for (const outcome of [503, 'close'] as TOutcome[]) {
      const { writes, error } = await run(app, action, opts, { write: () => outcome });
      expect(writes).toHaveLength(times);
      // the service recognizes a repeated message by its ID
      const ids = writes.map((write) => /MessageDeduplicationId\W+(\w+)/.exec(write)?.[1]);
      expect(ids).toEqual(writes.map(() => opts.message_deduplication_id));
      expect(error?.message.includes(TEXT)).toBe(times === 1);
    }
  });

  it('repeats no message once the service could have forgotten its ID', async () => {
    const start = Date.now();
    const { writes, error } = await run(
      'amazon-sqs',
      'create_message',
      {
        queue_url: `${queue}.fifo`,
        message_body: 'b',
        message_group_id: 'g',
        message_deduplication_id: 'd',
      },
      {
        write: (count) => {
          // the first repeat is sent 59 seconds after the first attempt, the next one would be after 61
          jest.spyOn(Date, 'now').mockReturnValue(start + (count === 1 ? 59000 : 61500));
          return count === 1 ? 'close' : 503;
        },
      }
    );
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(TEXT);
  });

  it('has no such limit for a message that the service refused as one too many', async () => {
    const start = Date.now();
    const { writes } = await run('amazon-ses', 'send_email', mail, {
      write: (count) => {
        jest.spyOn(Date, 'now').mockReturnValue(start + count * 120000);
        return 400;
      },
      answer: failure('Throttling'),
    });
    expect(writes).toHaveLength(3);
  });

  it.each<[string | undefined, boolean]>([
    ['r', false],
    [undefined, true],
  ])(
    'CloudFront invalidation with the reference %s: ends the action: %s',
    async (reference, ends) => {
      let add: any;
      writeOnce({ middlewareStack: { addRelativeTo: (middleware: any) => (add = middleware) } });
      const failed = { $metadata: { httpStatusCode: 503 }, message: 'the error of the library' };
      const send = add(() => Promise.reject(failed), { commandName: 'CreateInvalidationCommand' });
      const error = await send({
        input: { InvalidationBatch: { CallerReference: reference } },
      }).catch((e: any) => e);
      expect(error.message.includes(TEXT)).toBe(ends);
      expect(error === failed).toBe(!ends);
    }
  );

  it('counts the time of each request by itself', async () => {
    const start = Date.now();
    const client = createSQSClient({ access_key_id: 'k', secret_access_key: 's' });
    const send = () =>
      client.send(
        new SendMessageCommand({
          QueueUrl: `${queue}.fifo`,
          MessageBody: 'b',
          MessageGroupId: 'g',
          MessageDeduplicationId: 'd',
        })
      );
    const fails: IScenario = { headers: NOW, write: (count) => (count === 1 ? 503 : 400) };
    expect((await service.run(fails, send)).writes).toHaveLength(2);
    jest.spyOn(Date, 'now').mockReturnValue(start + 120000);
    expect((await service.run(fails, send)).writes).toHaveLength(2);
  });

  it('repeats an invalidation of CloudFront with the same reference, by which the service recognizes it', async () => {
    for (const outcome of [503, 'close'] as TOutcome[]) {
      const { writes } = await run(
        'amazon-cloudfront',
        'invalidate_item',
        { distribution_id: 'd', paths: ['/a'] },
        { write: () => outcome }
      );
      const references = writes.map((write) => /<CallerReference>([^<]+)</.exec(write)?.[1]);
      expect(references).toHaveLength(3);
      expect(references[0]).toBeTruthy();
      expect(new Set(references).size).toBe(1);
    }
  });
});

describe('an action that writes several times', () => {
  it('says that the entry exists if publishing it fails', async () => {
    const { writes, error } = await run(
      'contentful',
      'create_entry',
      { ...entry, content_type_id: 'c', fields: { a: 'x' }, publish: true },
      { answer: contentful, write: (count) => (count === 2 ? 503 : 200) }
    );
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain(`The entry was created, but the next step failed: ${TEXT}`);
  });

  it('says that the field is marked if removing it fails', async () => {
    const { writes, error } = await run(
      'contentful',
      'delete_field_from_content_type',
      { ...entry, content_type_id: 'c', field_id: 'f' },
      { answer: contentful, write: (count) => (count === 2 ? 503 : 200) }
    );
    expect(writes).toHaveLength(2);
    expect(error?.message).toContain('The field was marked as omitted, but the next step failed');
  });

  it.each([
    ['delete_entry', entry],
    ['delete_asset', { ...entry, asset_id: 'a' }],
  ])('%s deletes nothing after an unconfirmed "unpublish"', async (action, opts) => {
    const failed = await run('contentful', action, opts, { answer: contentful, write: () => 503 });
    expect(failed.writes).toHaveLength(1);
    expect(failed.writes[0]).toContain('/published');
    expect(failed.error?.message).toContain(TEXT);

    // an "unpublish" that is refused does not stop the action
    const refused = await run('contentful', action, opts, {
      answer: contentful,
      write: (count) => (count === 1 ? 400 : 200),
    });
    expect(refused.error).toBeUndefined();
    expect(refused.writes).toHaveLength(2);
  });

  describe('Teams update-channel', () => {
    const answer = (_method: string, url: string) =>
      /members/.test(url)
        ? // the member with the user ID of the filter
          { value: [{ id: 'm', userId: /eq%20(?:'|%27)(\w+)(?:'|%27)$/.exec(url)?.[1] }] }
        : { id: 'c', membershipType: 'private' };
    const opts = {
      teamId: 't',
      channelId: 'c',
      displayName: 'n',
      addMembers: ['1', '2'],
      removeMembers: ['3'],
    };

    it('ends after an unconfirmed member and says what was done', async () => {
      const { writes, error } = await run('teams', 'update-channel', opts, {
        answer,
        write: (count) => (count === 3 ? 503 : 200),
      });
      expect(writes).toHaveLength(3);
      expect(error?.message).toContain(TEXT);
      expect(error?.message).toContain(
        'Done before this request: the channel was updated, members added: 1, members removed: 0'
      );
    });

    it('ends after an unconfirmed removal and says what was done', async () => {
      const { writes, error } = await run(
        'teams',
        'update-channel',
        { ...opts, removeMembers: ['3', '4'] },
        { answer, write: (count) => (count === 4 ? 503 : 200) }
      );
      expect(writes).toHaveLength(4);
      expect(error?.message).toContain(TEXT);
      expect(error?.message).toContain('members added: 2, members removed: 0');
    });

    it('skips a member that the service refuses', async () => {
      const { writes, error, result } = await run('teams', 'update-channel', opts, {
        answer,
        write: (count) => (count === 3 ? 403 : 200),
      });
      expect(error).toBeUndefined();
      expect(writes).toHaveLength(4);
      expect(result).toMatchObject({ addedMembers: ['1'], removedMembers: ['3'] });
    });
  });

  it('Teams delete-meeting reports a refusal in its result, and an unconfirmed request as an error', async () => {
    const refused = await run('teams', 'delete-meeting', MEETING, { write: () => 403 });
    expect(refused.result).toMatchObject({ success: false });
    const failed = await run('teams', 'delete-meeting', MEETING, { write: () => 503 });
    expect(failed.writes).toHaveLength(1);
    expect(failed.error?.message).toContain(TEXT);
  });
});

describe('an action that goes on after a refused write', () => {
  const stopped = (error: unknown) => {
    try {
      stopIfUnconfirmed(error, 'records created: 3');
    } catch (stop) {
      return (stop as Error).message;
    }
    return undefined;
  };
  const coded = (code: string) => Object.assign(new Error('e'), { code });

  it.each<[string, unknown, string]>([
    ['a server error', { message: 'e', status: 503 }, `${TEXT} (HTTP status 503)`],
    ['a request time-out', { message: 'e', statusCode: 408 }, `${TEXT} (HTTP status 408)`],
    ['a closed connection', coded('ECONNRESET'), `${TEXT} (no answer)`],
    ["one in a tenant's program", coded('SOCKET-CLOSED'), `${TEXT} (no answer)`],
    ['a refusal of the host', { message: 'e', cause: coded('TS-TENANT-EGRESS-DENIED') }, 'e'],
    ['a network error of QorusRequest', { message: 'e', statusCode: 0 }, `${TEXT} (no answer)`],
    ['an unconfirmed request', new UnconfirmedRequestError(500), `${TEXT} (HTTP status 500)`],
    ['an error that does not tell its status', { name: 'INTERNAL-ERROR', message: 'e' }, 'e'],
    ['a connection that is never opened', { message: 'e', syscall: 'connect' }, 'e'],
  ])('ends after %s, and says what was done before', (_, error, reason) => {
    expect(stopped(error)).toBe(`${reason}. Done before this request: records created: 3`);
  });

  it.each<[string, unknown]>([
    ['a refused request', { message: 'e', status: 422 }],
    ['a rate limit', { message: 'e', response: { status: 429 } }],
    ['an error of the action itself', new Error('e')],
  ])('goes on after %s', (_, error) => {
    expect(stopped(error)).toBeUndefined();
  });
});

describe('the error that takes the place of one without an answer', () => {
  it.each<[string, unknown, string]>([
    [
      'a closed connection',
      Object.assign(new Error('e'), { code: 'ECONNRESET' }),
      `${TEXT} (no answer)`,
    ],
    ['an error that does not tell its cause', new Error('e'), `${TEXT} (no answer)`],
    ['a failure of the library itself', { message: 'm', cause: new ReferenceError('e') }, 'e'],
    ['a value that no request can have', new TypeError('e'), 'e'],
    [
      'the same, in an error of the library',
      Object.assign(new Error('m'), {
        cause: Object.assign(new Error('e'), { code: 'ERR_INVALID_CHAR' }),
      }),
      'm',
    ],
    [
      'a header that fetch() refuses at the end',
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_INVALID_ARG' } }),
      'fetch failed',
    ],
    [
      'a redirect to an invalid address',
      Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL' }),
      }),
      `${TEXT} (no answer)`,
    ],
    [
      'the same, in an error of another client',
      { code: 'ERR_FR_REDIRECTION_FAILURE', cause: { code: 'ERR_INVALID_URL' } },
      `${TEXT} (no answer)`,
    ],
    ['an error of fetch() that has no cause', new TypeError('fetch failed'), `${TEXT} (no answer)`],
    [
      'a connection that closed during fetch()',
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } }),
      `${TEXT} (no answer)`,
    ],
    [
      'a module that a tenant has not',
      new Error('QORE_TENANT_DENIED_BUILTIN: e'),
      'QORE_TENANT_DENIED_BUILTIN: e',
    ],
  ])('%s', (_, error, text) => {
    expect(getUnconfirmedError(error).message).toBe(text);
  });
});

describe('an error after a redirect is never one of a request that was not sent', () => {
  it.each<[string, unknown, string]>([
    [
      'a connection that could not be opened',
      Object.assign(new Error('e'), { syscall: 'connect' }),
      'no answer after a redirect',
    ],
    ['a value that no request can have', new TypeError('e'), 'no answer after a redirect'],
    [
      'a refusal of the host',
      new Error('TS-TENANT-EGRESS-DENIED: e'),
      'redirect refused: TS-TENANT-EGRESS-DENIED: e',
    ],
  ])('%s', (_, error, detail) => {
    expect(getUnconfirmedError(error, undefined, true).message).toBe(`${TEXT} (${detail})`);
  });
});

describe('a connection counts as never opened', () => {
  const failed = (syscall: string) => Object.assign(new Error('e'), { syscall });

  it.each<[string, unknown, boolean]>([
    ['if it could not be opened', failed('connect'), true],
    ['if the name has no address', { cause: failed('getaddrinfo') }, true],
    ['if no address of the host could be reached', { errors: [failed('connect')] }, true],
    ['not if one address was reached', { errors: [failed('connect'), failed('read')] }, false],
    ['if an error of node-fetch says so', { cause: { erroredSysCall: 'connect' } }, true],
    ['not if it was closed later', failed('read'), false],
    ['not if an error of node-fetch says so', { erroredSysCall: 'read' }, false],
    ['not if the error does not tell', new Error('connect ECONNREFUSED'), false],
  ])('%s', (_, error, expected) => {
    expect(wasNeverSent(error)).toBe(expected);
  });
});

describe('writes that follow another one', () => {
  it.each<[TOutcome, number]>([
    [429, 2],
    [503, 1],
    ['close', 1],
  ])('of Google Sheets cells after %s: %s request(s)', async (outcome, times) => {
    const { writes, error } = await run(
      'google-sheets',
      'create_spreadsheet_column',
      { spreadsheet_id: 's', sheet_id: '7', column_title: 'c', column_index: 0 },
      {
        answer: answerOf('google-sheets'),
        write: (count) => (count === 2 ? outcome : 200),
      }
    );
    expect(writes.filter((write) => write === writes[1])).toHaveLength(times);
    expect(error?.message.includes(TEXT)).toBe(outcome === 429 ? undefined : true);
  });

  it.each<[TOutcome, string | undefined]>([
    [503, `${TEXT} (HTTP status 503)`],
    ['close', `${TEXT} (no answer)`],
    [400, 'status code 400'],
    ['refuse', undefined],
  ])('of Google Sheets, one that its library never repeats, after %s', async (outcome, text) => {
    const { writes, error } = await run(
      'google-sheets',
      'delete_row',
      { spreadsheet_id: 's', sheet_id: '7', row_index: 2 },
      { write: () => outcome }
    );
    expect(writes).toHaveLength(1);
    expect(error?.message).toContain(text ?? 'ECONNREFUSED');
    expect(error!.message.includes(TEXT)).toBe(text?.startsWith(TEXT) ?? false);
  });
});

describe('a request of Google Tasks and YouTube that writes', () => {
  const found = {
    items: [{ id: 'v', snippet: { title: 't', categoryId: '1' }, status: {} }],
    id: '7',
    title: 't',
  };

  it.each<[string, string, Record<string, any>]>([
    ['google-tasks', 'delete_task', { taskList: '7', task: '7' }],
    ['google-tasks', 'delete_task_list', { id: '7' }],
    ['google-tasks', 'update_task', { taskList: '7', task: '7', title: 't' }],
    ['google-tasks', 'update_task_list', { id: '7', title: 't' }],
    ['youtube', 'update_video_details', { video: 'v', title: 't' }],
  ])('%s %s is sent once, and again after 429 only', async (app, action, opts) => {
    for (const [outcome, cause] of [
      [503, 'HTTP status 503'],
      ['close', 'no answer'],
    ] as Array<[TOutcome, string]>) {
      const { writes, error } = await run(app, action, opts, {
        answer: () => found,
        write: () => outcome,
      });
      expect(writes).toHaveLength(1);
      expect(error?.message).toContain(`${TEXT} (${cause})`);
    }
    const { writes, error } = await run(app, action, opts, {
      answer: () => found,
      write: (count) => (count === 1 ? 429 : 200),
    });
    expect(writes).toHaveLength(2);
    expect(error).toBeUndefined();
  });

  it('one that reads is repeated', async () => {
    const { reads } = await run(
      'google-tasks',
      'list_tasks_lists',
      {},
      { answer: () => found, read: () => 503 }
    );
    expect(reads).toHaveLength(4);
  });
});

/**
 * Each writing request of the Google apps that share these clients, with its number in the action and its host;
 * "logged" if the action goes on after the error of this request and only logs it
 */
const GOOGLE_WRITES: Array<[...TCall, request: number, host: string, error?: 'logged']> = [
  ['google-contacts', 'create_contact', { first_name: 'n' }, 1, 'people.googleapis.com'],
  ['google-contacts', 'create_group', { name: 'n' }, 1, 'people.googleapis.com'],
  [
    'google-contacts',
    'add_contact_to_group',
    { group_resource_name: 'contactGroups/g', contact_resource_name: 'people/p' },
    1,
    'people.googleapis.com',
  ],
  [
    'google-docs',
    'append_text_to_document',
    { document_id: 'd', text: 't' },
    1,
    'docs.googleapis.com',
  ],
  ['google-docs', 'upload_document', { file: FILE }, 1, 'www.googleapis.com'],
  [
    'google-docs',
    'create_document_from_text',
    { document_name: 'n', document_content: 'c' },
    1,
    'www.googleapis.com',
  ],
  ['google-docs', 'create_document_from_template', FROM_TEMPLATE, 1, 'www.googleapis.com'],
  ['google-docs', 'create_document_from_template', FROM_TEMPLATE, 2, 'docs.googleapis.com'],
  [
    'google-docs',
    'create_document_from_template',
    { ...FROM_TEMPLATE, share_with_template_collaborators: true },
    3,
    'www.googleapis.com',
    'logged',
  ],
  [
    'google-docs',
    'create_document_from_text',
    { document_name: 'n', document_content: 'c', export_format: 'pdf' },
    2,
    'www.googleapis.com',
    'logged',
  ],
  ['google-forms', 'create_form', { title: 't' }, 1, 'forms.googleapis.com'],
  ['google-forms', 'create_form', { title: 't' }, 2, 'forms.googleapis.com'],
  [
    'google-forms',
    'create_form',
    { title: 't', questions: [{ title: 'q', type: 'TEXT' }] },
    3,
    'forms.googleapis.com',
  ],
  [
    'google-forms',
    'update_form_publish_settings',
    { form_id: 'f', is_published: true },
    1,
    'forms.googleapis.com',
  ],
  [
    'google-sheets',
    'create_spreadsheet',
    { title: 't', source_spreadsheet_id: 's' },
    1,
    'www.googleapis.com',
  ],
];

describe.each(GOOGLE_WRITES)('%s %s %j, writing request %i', (...row) => {
  const [app, action, opts, request, host, logged] = row;
  const answer = (method: string, url: string) =>
    app === 'google-forms'
      ? { formId: 'f' }
      : app === 'google-sheets'
        ? { id: 's' }
        : /\/permissions/.test(url)
          ? { permissions: [{ type: 'user', role: 'writer', emailAddress: 'a@example.com' }] }
          : answerOf(app)?.(method, url);
  const start = async (outcome: TOutcome, location: string, after: TOutcome = 200) => {
    const log = jest.spyOn(console, 'error').mockClear();
    const { error, ...rest } = await run(app, action, opts, {
      answer,
      headers: { ...NOW, location },
      write: (count) => (count === request ? outcome : count < request ? 200 : after),
    });
    if (!logged) {
      return { ...rest, error };
    }
    expect(error).toBeUndefined();
    const errors = log.mock.calls.flat().filter((one) => one instanceof Error);

    return { ...rest, error: errors[0] as Error | undefined };
  };

  it('is sent to the host of the service', async () => {
    const { writes, hosts, error } = await start(200, '/other');
    expect(error).toBeUndefined();
    expect(writes.length).toBeGreaterThanOrEqual(request);
    expect(hosts.map((one) => one?.replace(':443', ''))).toContain(host);
  });

  it.each([301, 302, 303, 307, 308])(
    'answered with %i to another host: nothing is sent there',
    async (status) => {
      for (const location of ['https://service.example.com/x', `https://${host}:8443/x`]) {
        const { writes, hosts, error } = await start(status, location);
        const sent = hosts.map((one) => one?.replace(':443', ''));
        expect(sent.filter((one) => !one?.endsWith('.googleapis.com'))).toEqual([]);
        expect(sent[sent.length - 1]).toBe(host);
        expect(writes).toHaveLength(request);
        expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
        expect(error?.message).not.toContain('example.com');
      }
    }
  );

  it('is sent once after a server error and after a missing answer', async () => {
    for (const [outcome, cause] of [
      [503, 'HTTP status 503'],
      ['close', 'no answer'],
    ] as Array<[TOutcome, string]>) {
      const { writes, error } = await start(outcome, '/other');
      expect(writes).toHaveLength(request);
      expect(error?.message).toContain(`${TEXT} (${cause})`);
    }
  });

  it('that the service refuses keeps its error', async () => {
    const { writes, error } = await start(403, '/other');
    expect(writes).toHaveLength(request);
    expect(error).toBeDefined();
    expect(error?.message).not.toContain(TEXT);
  });
});

it.each<TCall>([
  ['google-docs', 'upload_document', { file: FILE }],
  ['google-docs', 'create_document_from_text', { document_name: 'n', document_content: 'c' }],
])(
  '%s %s sends a stream, which cannot be sent again: 307 and 308 at the same host are not followed',
  async (app, action, opts) => {
    for (const status of [307, 308]) {
      const { writes, hosts, error } = await run(app, action, opts, {
        headers: { ...NOW, location: '/other' },
        write: (count) => (count === 1 ? status : 200),
      });
      expect(writes).toHaveLength(1);
      expect(hosts).toHaveLength(1);
      expect(error?.message).toContain(`${TEXT} (HTTP status ${status})`);
    }
  }
);

it.each<TCall>([
  ['google-contacts', 'list_groups', {}],
  ['google-docs', 'get_document_by_id', { document_id: 'd' }],
  ['google-docs', 'search_documents', {}],
  ['google-forms', 'get_form', { form_id: 'f' }],
])(
  '%s %s, which only reads, follows a redirect to another host as before',
  async (app, action, opts) => {
    for (const status of [302, 303, 307, 308]) {
      const { hosts } = await run(app, action, opts, {
        headers: { ...NOW, location: 'https://service.example.com/x' },
        read: (count) => (count === 1 ? status : 200),
      });
      expect([status, hosts.includes('service.example.com')]).toEqual([status, true]);
    }
  }
);

describe('a registration at Patreon', () => {
  it.each<TOutcome>([429, 503, 'close'])('is sent once also after %s', async (outcome) => {
    const trigger = require('../apps/patreon')
      .default('en')
      .actions.find((item: any) => item.webhook_register);
    const opts = { campaignId: 'c', trigger: 'posts:publish' };
    const { writes, error } = await service.run(
      {
        headers: NOW,
        answer: () => ({ data: { id: '1', attributes: { secret: 's' } } }),
        write: (count) => (count === 1 ? outcome : 200),
      },
      () =>
        trigger.webhook_register(
          { conn_opts: inventedConnection, opts, data: opts },
          'https://hook.example.com/x'
        )
    );
    expect(writes).toHaveLength(1);
    expect(error).toBeDefined();
    if (outcome !== 429) {
      expect(error?.message).toContain(TEXT);
    }
  });
});

describe('the host of a request at Patreon', () => {
  const patreon = require('../apps/patreon').default('en');
  const trigger = patreon.actions.find((item: any) => item.webhook_register);
  const opts = { campaignId: 'c', trigger: 'posts:publish' };
  const context = { conn_opts: inventedConnection, opts, data: opts };
  const HOST = 'www.patreon.com';
  const register = () => trigger.webhook_register(context, 'https://hook.example.com/x');
  const deregister = () =>
    trigger.webhook_deregister(context, 'https://hook.example.com/x', { webhookId: '1' });
  const scenario: IScenario = {
    headers: NOW,
    answer: () => ({ data: { id: '1', attributes: { secret: 's' } } }),
  };

  it('is that of the connection', () => {
    expect(new URL(patreon.rest.url).host).toBe(HOST);
  });

  it.each([
    ['a registration', register],
    ['the end of a registration', deregister],
  ])('%s: the same, so that a redirect to it does not come first', async (_, code) => {
    const { writes, hosts, error } = await service.run(
      {
        ...scenario,
        headers: { ...NOW, location: `https://${HOST}/api/oauth2/v2/webhooks` },
        write: (_count, host) => (host === HOST ? 200 : 308),
      },
      code
    );
    expect(error).toBeUndefined();
    expect(hosts).toEqual([HOST]);
    expect(writes).toHaveLength(1);
  });

  it.each(
    patreon.actions.filter((item: any) => item.api_function).map(({ action }: any) => action)
  )('%s: the same', async (action) => {
    const { hosts } = await run(
      'patreon',
      action,
      { campaignId: 'c', postId: 'p', memberId: 'm' },
      scenario
    );
    expect(hosts.length).toBeGreaterThan(0);
    expect(new Set(hosts)).toEqual(new Set([HOST]));
  });
});
