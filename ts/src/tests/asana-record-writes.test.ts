// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { clearMappingsCache } from '../apps/asana/helpers/record-based/constants';
import { createAsanaRecords } from '../apps/asana/helpers/record-based/create-records';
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

/** Asana creates one task per POST /api/1.0/tasks request */
const BATCH_SIZE = 1;
const context: any = { conn_opts: { token: 'invented' } };
const opts: any = { table: 'Acme|Roadmap' };

const answer = (_method: string, url: string) => {
  if (url.includes('/workspaces/ws1/projects')) {
    return { data: [{ gid: 'proj1', name: 'Roadmap' }] };
  }
  if (url.includes('/workspaces/ws1/custom_fields')) {
    return { data: [] };
  }
  if (url.includes('/workspaces')) {
    return { data: [{ gid: 'ws1', name: 'Acme' }] };
  }
  return {};
};

const getReply = (stored: StoredRecords) => (_method: string, url: string, body: string) => {
  if (!url.includes('/tasks')) {
    return undefined;
  }
  const name: string = JSON.parse(body).data?.name;
  if (isRefused(name)) {
    return {
      status: 400,
      body: {
        errors: [
          {
            message: `name: ${name} is not valid`,
            help: 'For more information on API status codes and how to handle them, read the docs.',
          },
        ],
      },
    };
  }
  const gid = stored.add(name);
  return {
    status: 201,
    body: {
      data: {
        gid,
        name,
        notes: '',
        completed: false,
        projects: [{ gid: 'proj1', name: 'Roadmap' }],
      },
    },
  };
};

const run = async (
  names: string[],
  scenario: (stored: StoredRecords) => IScenario = () => ({})
) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ answer, reply: getReply(stored), ...scenario(stored) }, () =>
    createAsanaRecords(context, { name: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('Asana: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('AsanaError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(`: name: ${first} is not valid`);
    } else {
      expect(outcome.result.name).toEqual(names);
    }
  });

  it('refuses a record with a missing task name while preserving earlier created records', async () => {
    const { error, writes, stored } = await run(['n1', '', 'n3']);
    expect(writes).toHaveLength(1);
    expect([...stored.names.values()]).toEqual(['n1']);
    expect(error.name).toBe('AsanaError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
    expect(error.message).toContain(
      'the first failure: record 2: Task name is required; refused: 2; not sent: 3'
    );
  });

  it('gives a record refused with HTTP 403 and later unsent records as not created', async () => {
    const { error, writes } = await run(getNames(3), (stored) => ({
      write: (count) => (count === 2 ? 403 : 200),
      reply: getReply(stored),
      answer: (method, url) =>
        method === 'POST'
          ? {
              errors: [
                {
                  message: 'You do not have access to this project',
                  help: 'For more information, read the docs.',
                },
              ],
            }
          : answer(method, url),
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('AsanaError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
    expect(error.message).toContain(
      'the first failure: record 2: You do not have access to this project; refused: 2; not sent: 3'
    );
  });

  it.each([
    [
      'an Asana server error with phrase',
      500,
      { errors: [{ message: 'Server Error', phrase: '6 sad squid snuggle softly' }] },
      undefined,
    ],
    ['a non-JSON gateway error', 502, undefined, '<html>Bad gateway</html>'],
    // server errors in Asana's own form with a text that no list knows: the status decides
    [
      'an error with another text (500)',
      500,
      { errors: [{ message: 'Something went wrong' }] },
      undefined,
    ],
    [
      'an error with another text (503)',
      503,
      { errors: [{ message: 'Service Unavailable' }] },
      undefined,
    ],
    [
      'an error with another text (504)',
      504,
      { errors: [{ message: 'The request timed out' }] },
      undefined,
    ],
  ])(
    'gives a record whose request ended with %s as possibly created, and sends no more',
    async (_label, status, body, errorPage) => {
      const { error, writes } = await run(getNames(3), (stored) => ({
        write: (count) => (count === 2 ? status : 200),
        reply: getReply(stored),
        answer: (method, url) => (method === 'POST' && body ? body : answer(method, url)),
        ...(errorPage && { errorPage }),
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('AsanaError');
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
    }
  );

  it('gives a record whose connection broke as possibly created, and sends no more', async () => {
    const { error, writes } = await run(getNames(3), (stored) => ({
      write: (count) => (count === 2 ? 'close' : 200),
      reply: getReply(stored),
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('AsanaError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
  });

  it.each([
    ['an answer with no data object', {}],
    ['an answer whose task has no gid', { data: { name: 'n2' } }],
    ['an answer whose task has a blank gid', { data: { gid: '   ', name: 'n2' } }],
  ])(
    'gives a record whose 201 reply is %s as possibly created, and sends no more',
    async (_label, badBody) => {
      const { error, writes } = await run(getNames(3), (stored) => ({
        reply: (method, url, body) =>
          url.includes('/tasks') && JSON.parse(body).data?.name === 'n2'
            ? { status: 201, body: badBody }
            : getReply(stored)(method, url, body),
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('AsanaError');
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
      expect(error.message).toContain('record 2: the answer does not give the ID of the record');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
    }
  );

  it('preserves created IDs and unsent records when formatting a created task with malformed nested data fails', async () => {
    const { error, writes } = await run(getNames(3), (stored) => ({
      reply: (method, url, body) =>
        url.includes('/tasks') && JSON.parse(body).data?.name === 'n2'
          ? {
              status: 200,
              body: {
                data: {
                  gid: stored.add('n2'),
                  name: 'n2',
                  followers: [null],
                },
              },
            }
          : getReply(stored)(method, url, body),
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('AsanaError');
    expect(error.created).toEqual([
      { record: 1, id: '1' },
      { record: 2, id: '2' },
    ]);
    expect(error.not_created).toEqual([3]);
    expect(error.message).toContain('afterwards: formatting created task 2 failed:');
    expect(error.message).toContain('not sent: 3');
  });

  it('preserves earlier created IDs when local payload construction fails for a later record', async () => {
    const stored = new StoredRecords();
    const badDueOn = {
      [Symbol.toPrimitive]() {
        throw new Error('invalid due_on object');
      },
    };
    const { error, writes } = await service.run({ answer, reply: getReply(stored) }, () =>
      createAsanaRecords(
        context,
        { name: ['n1', 'n2', 'n3'], due_on: [null, badDueOn, null] },
        opts
      )
    );
    expect(writes).toHaveLength(1);
    expect((error as any).name).toBe('AsanaError');
    expect((error as any).created).toEqual([{ record: 1, id: '1' }]);
    expect((error as any).not_created).toEqual([2, 3]);
    expect((error as any).message).toContain(
      'record 2: invalid due_on object; refused: 2; not sent: 3'
    );
  });
});
