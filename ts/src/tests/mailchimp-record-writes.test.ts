// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { clearMappingsCache } from '../apps/mailchimp/helpers/record-based/constants';
import { createMailchimpRecords } from '../apps/mailchimp/helpers/record-based/create-records';
import {
  expectCreation,
  getNames,
  getWriteCases,
  isRefused,
  StoredRecords,
} from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

beforeEach(() => clearMappingsCache());

/** Mailchimp creates one member per request */
const BATCH_SIZE = 1;
const context: any = { conn_opts: { token: 'invented', datacenter: 'us1' } };
const opts: any = { table: 'Subscribers' };

/** The answer to GET /3.0/lists */
const answer = (_method: string, url: string) =>
  url.includes('/3.0/lists') && !url.includes('/members')
    ? {
        lists: [{ id: 'list-1', name: 'Subscribers' }],
        total_items: 1,
      }
    : {};

const getEmail = (body: string): string => JSON.parse(body).email_address;

/** Mailchimp's answer: the created member, or a 400 RFC 7807 error for a refused email */
const getReply = (stored: StoredRecords) => (_method: string, url: string, body: string) => {
  if (!url.includes('/members')) {
    return undefined;
  }
  const email = getEmail(body);
  if (isRefused(email)) {
    return {
      status: 400,
      body: {
        type: 'https://mailchimp.com/developer/marketing/docs/errors/',
        title: 'Invalid Resource',
        status: 400,
        detail: `${email} looks fake or invalid, please enter a real email address.`,
      },
    };
  }
  return {
    status: 200,
    body: {
      id: stored.add(email),
      email_address: email,
      unique_email_id: `u-${email}`,
      web_id: 1,
      email_type: 'html',
      status: 'subscribed',
      merge_fields: {},
      stats: { avg_open_rate: 0, avg_click_rate: 0 },
      ip_signup: '',
      timestamp_signup: '',
      ip_opt: '',
      timestamp_opt: '',
      member_rating: 2,
      last_changed: '2026-01-01T00:00:00Z',
      language: '',
      vip: false,
      email_client: '',
      location: {
        latitude: 0,
        longitude: 0,
        gmtoff: 0,
        dstoff: 0,
        country_code: '',
        timezone: '',
      },
      tags_count: 0,
      tags: [],
      list_id: 'list-1',
    },
  };
};

const run = async (scenario: IScenario, emails: unknown[]) => {
  const outcome = await service.run({ answer, ...scenario }, () =>
    createMailchimpRecords(context, { email_address: emails }, opts)
  );
  return { ...outcome, error: outcome.error as any };
};

describe('Mailchimp: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const stored = new StoredRecords();
    const outcome = await run({ reply: getReply(stored) }, names);
    expectCreation(outcome, names, stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('MailchimpError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(
        `${first} looks fake or invalid, please enter a real email address.`
      );
    } else {
      expect(outcome.result.email_address).toEqual(names);
    }
  });

  it('refuses a record missing email_address without losing earlier created records', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await run({ reply: getReply(stored) }, ['n1', '', 'n3']);
    expect(writes).toHaveLength(1);
    expect(error.name).toBe('MailchimpError');
    expect(error.message).toBe(
      'Only 1 of 3 records were created in table "Subscribers"; the first failure: record 2: ' +
        'email_address is required to create a member; refused: 2; not sent: 3; created (record = ID): 1 = 1'
    );
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
  });

  it('marks a whole-request 4xx refusal as not created and preserves earlier records', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await run(
      {
        write: (count) => (count === 2 ? 401 : 200),
        reply: getReply(stored),
        answer: (method, url) =>
          method === 'GET'
            ? answer(method, url)
            : {
                title: 'API Key Invalid',
                status: 401,
                detail:
                  'Your API key may be invalid, or you have attempted to access the wrong datacenter.',
              },
      },
      getNames(3)
    );
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('MailchimpError');
    expect(error.message).toContain('record 2: Your API key may be invalid');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
  });

  it.each([
    [
      'a 500 server error',
      500,
      { title: 'Internal Server Error', status: 500, detail: 'An unexpected error occurred.' },
      undefined,
    ],
    ['a 502 HTML error page', 502, undefined, '<html>Bad gateway</html>'],
    ['a 408 timeout status', 408, undefined, '<html>Request Timeout</html>'],
  ])(
    'marks a record whose request ended with %s as possibly created and stops',
    async (_label, status, body, errorPage) => {
      const stored = new StoredRecords();
      const { error, writes } = await run(
        {
          write: (count) => (count === 2 ? status : 200),
          reply: getReply(stored),
          answer: (method, url) => (method === 'GET' ? answer(method, url) : (body ?? {})),
          ...(errorPage ? { errorPage } : {}),
        },
        getNames(3)
      );
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('MailchimpError');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it.each(['close', 'garble', 'empty'] as const)(
    'marks a record whose request ended with %s as possibly created and stops',
    async (outcome) => {
      const stored = new StoredRecords();
      const { error, writes } = await run(
        {
          write: (count) => (count === 2 ? outcome : 200),
          reply: getReply(stored),
        },
        getNames(3)
      );
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('MailchimpError');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it.each([
    ['omits the ID', { email_address: 'n2', status: 'subscribed' }],
    ['has a blank ID', { id: '   ', email_address: 'n2', status: 'subscribed' }],
  ])(
    'marks a record whose 200 answer %s as possibly created and stops',
    async (_label, badBody) => {
      const stored = new StoredRecords();
      const { error, writes } = await run(
        {
          reply: (method, url, body) =>
            getEmail(body) === 'n2'
              ? { status: 200, body: badBody }
              : getReply(stored)(method, url, body),
        },
        getNames(3)
      );
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('MailchimpError');
      expect(error.message).toContain('record 2: the answer does not give the ID of the record');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it('gives every member as created if a record cannot be made of an answer', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await run(
      {
        reply: (method, url, body) => {
          const answer = getReply(stored)(method, url, body);
          // tags that are no list
          return answer && { ...answer, body: { ...answer.body, tags: 'x' } };
        },
      },
      ['n1', 'n2']
    );
    expect(writes).toHaveLength(2);
    expect(error.message).toMatch(
      /^All 2 records were created in table "Subscribers"; afterwards: making records of the created members failed: /
    );
    expect(error.created).toEqual([
      { record: 1, id: '1' },
      { record: 2, id: '2' },
    ]);
    expect(error.not_created).toEqual([]);
  });

  it('keeps earlier member IDs when preparing a later member payload fails', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await run(
      { reply: getReply(stored) },
      ['n1', BigInt(2) as unknown as string, 'n3']
    );
    expect(writes).toHaveLength(1);
    expect(error.name).toBe('MailchimpError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
  });
});
