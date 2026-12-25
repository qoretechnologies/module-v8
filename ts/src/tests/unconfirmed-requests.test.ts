// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  getUnconfirmedError,
  stopIfUnconfirmed,
  UnconfirmedRequestError,
  wasNeverSent,
} from '../global/helpers/unconfirmed-request';
import { inventedConnection } from './helpers/invented-values';
import { answerOf } from './helpers/writing-calls';
import { IScenario, StandInService, TOutcome } from './helpers/stand-in-service';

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
const NOW = { 'retry-after': '0' };

const run = (app: string, action: string, opts: Record<string, any>, scenario: IScenario) => {
  const found = require(`../apps/${app}`)
    .default('en')
    .actions.find((item: any) => item.action === action);

  return service.run({ headers: NOW, ...scenario }, () =>
    found.api_function(opts, {}, { conn_opts: inventedConnection, opts })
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
const entry = { space_id: 's', environment_id: 'master', entry_id: 'e' };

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

describe('a request that only reads is sent again', () => {
  it.each<TCall>([
    ['outlook', 'list-contacts', {}],
    ['active-directory', 'get_user', { user_id: 'u' }],
    ['webflow', 'get_order', { site: 's', order: 'o' }],
    ['contentful', 'get_content_type', { ...entry, content_type_id: 'c' }],
    ['claude', 'list_models', {}],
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
  ])('sends a message to %s', async (_title, [app, action, opts], times) => {
    const { writes } = await run(app, action, opts, { write: () => 503 });
    expect(writes).toHaveLength(times);
  });
});

describe('an action that writes several times', () => {
  const item = { sys: { id: 'e', version: 1, publishedVersion: 1 }, fields: {} };
  const contentful = (_method: string, url: string) =>
    /locales/.test(url)
      ? { items: [{ code: 'en-US', default: true }] }
      : /content_types/.test(url)
        ? { ...item, name: 'n', fields: [{ id: 'f', name: 'f', type: 'Symbol' }] }
        : item;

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
      /members/.test(url) ? { value: [{ id: 'm' }] } : { id: 'c', membershipType: 'private' };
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
    const opts = { meetingSource: 'personal', meetingId: 'm' };
    const refused = await run('teams', 'delete-meeting', opts, { write: () => 403 });
    expect(refused.result).toMatchObject({ success: false });
    const failed = await run('teams', 'delete-meeting', opts, { write: () => 503 });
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
    [
      'a module that a tenant has not',
      new Error('QORE_TENANT_DENIED_BUILTIN: e'),
      'QORE_TENANT_DENIED_BUILTIN: e',
    ],
  ])('%s', (_, error, text) => {
    expect(getUnconfirmedError(error).message).toBe(text);
  });
});

describe('a connection counts as never opened', () => {
  const failed = (syscall: string) => Object.assign(new Error('e'), { syscall });

  it.each<[string, unknown, boolean]>([
    ['if it could not be opened', failed('connect'), true],
    ['if the name has no address', { cause: failed('getaddrinfo') }, true],
    ['if no address of the host could be reached', { errors: [failed('connect')] }, true],
    ['not if one address was reached', { errors: [failed('connect'), failed('read')] }, false],
    ['not if it was closed later', failed('read'), false],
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
    expect(!error).toBe(outcome === 429);
  });
});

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
