// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// the pause between sequential NetSuite requests does not slow the tests
jest.mock('../global/helpers', () => ({
  ...jest.requireActual('../global/helpers'),
  delay: jest.fn().mockResolvedValue(undefined),
}));

import { createNetsuiteRecords } from '../apps/netsuite/helpers/record-based/create-records';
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

/** NetSuite creates one record per request */
const BATCH_SIZE = 1;
const context: any = { conn_opts: { token: 'invented', account_id: 'acct123' } };
const opts: any = { table: 'customer' };

const getCompanyName = (body: string): string => JSON.parse(body).companyName;

/**
 * NetSuite POST returns 204 with Location header pointing to the created record, or a 400 RFC 7807
 * error with o:errorDetails for a refused record. Follow-up GET reads the stored record back.
 */
const makeHandlers = (stored: StoredRecords) => {
  const headers: Record<string, string> = {};
  const reply = (_method: string, url: string, body: string) => {
    if (!url.includes('/services/rest/record/v1/customer')) {
      return undefined;
    }
    const name = getCompanyName(body);
    if (isRefused(name)) {
      delete headers.location;
      return {
        status: 400,
        body: {
          type: 'https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.1',
          title: 'Bad Request',
          status: 400,
          'o:errorDetails': [
            {
              detail: `Invalid value for companyName: ${name}`,
              'o:errorCode': 'USER_ERROR',
            },
          ],
        },
      };
    }
    const id = stored.add(name);
    headers.location = `https://acct123.suitetalk.api.netsuite.com/services/rest/record/v1/customer/${id}`;
    return { status: 204, body: '' };
  };
  const answer = (method: string, url: string) => {
    if (method === 'GET') {
      const id = url.split('/').pop() || '';
      return { id, companyName: stored.names.get(id), subsidiary: '1' };
    }
    return {};
  };
  return { headers, reply, answer };
};

const run = async (
  names: string[],
  scenarioFactory?: (stored: StoredRecords, defaults: ReturnType<typeof makeHandlers>) => IScenario
) => {
  const stored = new StoredRecords();
  const defaults = makeHandlers(stored);
  const scenario: IScenario = scenarioFactory ? scenarioFactory(stored, defaults) : defaults;
  const outcome = await service.run(scenario, () =>
    createNetsuiteRecords(context, { companyName: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('NetSuite: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('NetsuiteRecordError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(`Invalid value for companyName: ${first}`);
    } else {
      expect(outcome.result.companyName).toEqual(names);
      // follow-up GET fields are included in the result
      expect(outcome.result.subsidiary).toEqual(names.map(() => '1'));
    }
  });

  it('falls back to created ID and original payload when follow-up GET fails', async () => {
    const outcome = await run(getNames(2), (_stored, defaults) => ({
      ...defaults,
      read: () => 500,
    }));
    expect(outcome.error).toBeUndefined();
    expect(outcome.result.id).toEqual(['1', '2']);
    expect(outcome.result.companyName).toEqual(['n1', 'n2']);
  });

  it('marks a whole-request 4xx refusal as not created and preserves earlier records', async () => {
    const { error, writes } = await run(getNames(3), (_stored, defaults) => ({
      ...defaults,
      write: (count) => (count === 2 ? 403 : 200),
      answer: (method, url) =>
        method === 'GET'
          ? defaults.answer(method, url)
          : {
              title: 'Forbidden',
              status: 403,
              'o:errorDetails': [{ detail: 'Insufficient permissions for record type customer.' }],
            },
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('NetsuiteRecordError');
    expect(error.message).toContain('record 2: Insufficient permissions for record type customer.');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
  });

  it.each([
    [
      'a 500 server error',
      500,
      {
        title: 'Internal Server Error',
        status: 500,
        'o:errorDetails': [{ detail: 'Unexpected NetSuite error.' }],
      },
      undefined,
    ],
    ['a 502 HTML error page', 502, undefined, '<html>Bad gateway</html>'],
    ['a 408 timeout status', 408, undefined, '<html>Request Timeout</html>'],
  ])(
    'marks a record whose request ended with %s as possibly created and stops',
    async (_label, status, body, errorPage) => {
      const { error, writes } = await run(getNames(3), (_stored, defaults) => ({
        ...defaults,
        write: (count) => (count === 2 ? status : 200),
        answer: (method, url) => (method === 'GET' ? defaults.answer(method, url) : (body ?? {})),
        ...(errorPage ? { errorPage } : {}),
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('NetsuiteRecordError');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it.each(['close', 'garble'] as const)(
    'marks a record whose request ended with %s as possibly created and stops',
    async (writeOutcome) => {
      const { error, writes } = await run(getNames(3), (_stored, defaults) => ({
        ...defaults,
        write: (count) => (count === 2 ? writeOutcome : 200),
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('NetsuiteRecordError');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it('marks a record whose 204 answer has no Location header as possibly created and stops', async () => {
    const { error, writes } = await run(getNames(3), (_stored, defaults) => ({
      ...defaults,
      reply: (method, url, body) => {
        if (getCompanyName(body) === 'n2') {
          delete defaults.headers.location;
          return { status: 204, body: '' };
        }
        return defaults.reply(method, url, body);
      },
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('NetsuiteRecordError');
    expect(error.message).toContain('record 2: the answer does not give the ID of the record');
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
  });

  it('marks a record whose Location header has no ID segment as possibly created and stops', async () => {
    const { error, writes } = await run(getNames(3), (_stored, defaults) => ({
      ...defaults,
      reply: (method, url, body) => {
        if (getCompanyName(body) === 'n2') {
          defaults.headers.location =
            'https://acct123.suitetalk.api.netsuite.com/services/rest/record/v1/customer/';
          return { status: 204, body: '' };
        }
        return defaults.reply(method, url, body);
      },
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('NetsuiteRecordError');
    expect(error.message).toContain('record 2: the answer does not give the ID of the record');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
  });

  it.each([
    ['another record type', '/services/rest/record/v1/vendor/887'],
    ['an unexpected path', '/other/path/887'],
    ['another host', 'https://other.example.com/services/rest/record/v1/customer/887'],
  ])(
    'marks a record whose Location header points to %s as possibly created and stops',
    async (_label, badLocation) => {
      const { error, writes } = await run(getNames(3), (_stored, defaults) => ({
        ...defaults,
        reply: (method, url, body) => {
          if (getCompanyName(body) === 'n2') {
            defaults.headers.location = badLocation;
            return { status: 204, body: '' };
          }
          return defaults.reply(method, url, body);
        },
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('NetsuiteRecordError');
      expect(error.message).toContain('record 2: the answer does not give the ID of the record');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it.each([
    ['a slash', 'customer/1', '/services/rest/record/v1/customer%2F1'],
    ['a question mark', 'customer?q=1', '/services/rest/record/v1/customer%3Fq=1'],
  ])('sends a record type with %s as one name of the address', async (_label, table, path) => {
    const { writes } = await service.run({ write: () => 400 }, () =>
      createNetsuiteRecords(context, { companyName: ['n1'] }, { table } as any)
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].split(' ', 2).join(' ')).toBe(`POST ${path}`);
  });

  it('refuses a record type that is no name of an address before sending anything', async () => {
    const { writes, error } = await service.run({}, () =>
      createNetsuiteRecords(context, { companyName: ['n1'] }, { table: '..' } as any)
    );
    expect(writes).toEqual([]);
    expect(error).toBeDefined();
  });

  it('marks a record whose Location ID exceeds 1,000 characters as unconfirmed and does not read it back', async () => {
    const longId = 'a'.repeat(1001);
    const { error, writes, reads } = await run(getNames(3), (_stored, defaults) => ({
      ...defaults,
      reply: (method, url, body) => {
        if (getCompanyName(body) === 'n2') {
          defaults.headers.location = `https://acct123.suitetalk.api.netsuite.com/services/rest/record/v1/customer/${longId}`;
          return { status: 204, body: '' };
        }
        return defaults.reply(method, url, body);
      },
    }));
    expect(writes).toHaveLength(2);
    expect(reads).toEqual([]);
    expect(error.name).toBe('NetsuiteRecordError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
  });
});
