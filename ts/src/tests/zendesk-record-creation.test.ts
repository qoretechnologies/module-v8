// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createZendeskRecords } from '../apps/zendesk/helpers/record-based/create-records';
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

/** Zendesk's create_many takes up to 100 records */
const BATCH_SIZE = 100;
const context: any = {
  conn_opts: { token: 'invented', url: 'https://example.zendesk.com/api/v2' },
};

/** A stand-in for Zendesk: create_many starts a job that has ended when its status is read */
class Zendesk {
  readonly stored = new StoredRecords();
  private jobs = new Map<string, object[]>();

  /** The results of a job: the ID of each created record, or the error of a refused one, with its place */
  reply = (_method: string, url: string, body: string) => {
    const data = JSON.parse(body);
    if (url.includes('/create_many')) {
      const results = (data.users as { name: string }[]).map(({ name }, index) =>
        isRefused(name)
          ? {
              index,
              error: 'UserCreateFailed',
              details: `Name: ${name} is not valid`,
              success: false,
            }
          : {
              index,
              id: Number(this.stored.add(name)),
              action: 'create',
              status: 'Created',
              success: true,
            }
      );
      const id = `job-${this.jobs.size + 1}`;
      this.jobs.set(id, results);
      return { status: 200, body: { job_status: { id, status: 'queued' } } };
    }
    if (url.includes('/custom_objects/things/records')) {
      const { name } = data.custom_object_record;
      return isRefused(name)
        ? {
            status: 422,
            body: { error: 'RecordInvalid', description: `Name: ${name} is not valid` },
          }
        : {
            status: 201,
            body: {
              custom_object_record: { id: this.stored.add(name), name, custom_object_fields: {} },
            },
          };
    }
    return undefined;
  };

  answer = (_method: string, url: string) => {
    const job = /job_statuses\/(job-\d+)/.exec(url)?.[1];
    if (job) {
      // the results come in another order than the records
      return {
        job_status: { id: job, status: 'completed', results: [...this.jobs.get(job)!].reverse() },
      };
    }
    if (url.includes('show_many')) {
      const ids = decodeURIComponent(/ids=([^&]*)/.exec(url)![1]).split(',');
      return {
        users: ids.reverse().map((id) => ({ id: Number(id), name: this.stored.names.get(id) })),
        next_page: null,
      };
    }
    return { user_fields: [], custom_object_fields: [], next_page: null };
  };
}

const run = async (
  names: string[],
  table = 'users',
  scenario: (zendesk: Zendesk) => IScenario = () => ({})
) => {
  const zendesk = new Zendesk();
  const outcome = await service.run(
    { answer: zendesk.answer, reply: zendesk.reply, ...scenario(zendesk) },
    () => createZendeskRecords(context, { name: names }, { table } as any)
  );
  return { ...outcome, error: outcome.error as any, stored: zendesk.stored };
};

describe('Zendesk: creating several users', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('ZendeskError');
      expect(outcome.error.message).toContain(
        `: UserCreateFailed: Name: ${names.find(isRefused)} is not valid`
      );
    } else {
      // the records that were read back are in the order of the given ones
      expect(outcome.result.name).toEqual(names);
    }
  });

  it('gives the records of a job that did not end as possibly created', async () => {
    const { error } = await run(getNames(2), 'users', (zendesk) => ({
      answer: (method, url) =>
        url.includes('job_statuses') ? { error: 'InternalError' } : zendesk.answer(method, url),
      // the first read is the one of the fields of the table
      read: (count) => (count === 1 ? 200 : 500),
    }));
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1-2'
    );
    expect(error.not_created).toEqual([]);
  });

  it('gives the records of a request that Zendesk refused in its error form as not created', async () => {
    const { error } = await run(getNames(2), 'users', () => ({
      write: () => 403,
      answer: () => ({ error: 'Forbidden', description: 'You do not have access to this page.' }),
    }));
    expect(error.message).toContain(
      'record 1: Forbidden: You do not have access to this page.; refused: 1-2'
    );
    expect(error.not_created).toEqual([1, 2]);
  });

  it('gives a duplicate the code for duplicate records', async () => {
    const { error } = await run(getNames(2), 'users', () => ({
      reply: () => ({ status: 200, body: { job_status: { id: 'job-x', status: 'queued' } } }),
      answer: (_method, url) =>
        url.includes('job_statuses')
          ? {
              job_status: {
                id: 'job-x',
                status: 'failed',
                results: [
                  { index: 0, id: 5, success: true },
                  {
                    index: 1,
                    error: 'DuplicateValue',
                    details: 'Email: n2@example.com already exists',
                  },
                ],
              },
            }
          : {},
    }));
    expect(error.errorCode).toBe('DUPLICATE-RECORD');
    expect(error.created).toEqual([{ record: 1, id: 5 }]);
    expect(error.not_created).toEqual([2]);
  });

  it('gives every record as created if reading them back fails', async () => {
    const { error } = await run(getNames(2), 'users', (zendesk) => ({
      answer: (method, url) =>
        url.includes('show_many') ? undefined : zendesk.answer(method, url),
      // after the fields of the table and the status of the job
      read: (count) => (count === 3 ? 500 : 200),
    }));
    expect(error.message).toMatch(
      /^All 2 records were created in table "users"; afterwards: reading the created/
    );
    expect(error.created).toEqual([
      { record: 1, id: 1 },
      { record: 2, id: 2 },
    ]);
  });

  it.each(['', '   '])(
    'marks a job result with a blank ID (%j) as possibly created',
    async (blankId) => {
      const { error } = await run(getNames(2), 'users', () => ({
        reply: () => ({ status: 200, body: { job_status: { id: 'job-blank', status: 'queued' } } }),
        answer: (_method, url) =>
          url.includes('job_statuses')
            ? {
                job_status: {
                  id: 'job-blank',
                  status: 'completed',
                  results: [
                    { index: 0, id: blankId, success: true },
                    { index: 1, id: 2, success: true },
                  ],
                },
              }
            : {},
      }));
      expect(error.name).toBe('ZendeskError');
      expect(error.created).toEqual([{ record: 2, id: 2 }]);
      expect(error.not_created).toEqual([]);
      expect(error.message).toContain(
        'record 1: the result of the job does not give the ID of the record'
      );
    }
  );

  it('keeps created IDs when formatting created records fails', async () => {
    const { error } = await run(getNames(2), 'users', (zendesk) => ({
      answer: (method, url) => {
        const res = zendesk.answer(method, url) as any;
        if (url.includes('show_many')) {
          return {
            ...res,
            users: res.users.map((user: any, i: number) =>
              i === 0 ? { ...user, custom_fields: [null] } : user
            ),
          };
        }
        return res;
      },
    }));
    expect(error.name).toBe('ZendeskError');
    expect(error.message).toContain('All 2 records were created in table "users"; afterwards:');
    expect(error.created).toEqual([
      { record: 1, id: 1 },
      { record: 2, id: 2 },
    ]);
    expect(error.not_created).toEqual([]);
  });

  it('marks a bodyless 204 create_many batch as possibly created and later batches as not sent', async () => {
    const { error, writes } = await run(getNames(BATCH_SIZE + 2), 'users', () => ({
      write: (count) => (count === 1 ? 'bare 204' : 200),
    }));
    expect(writes).toHaveLength(1);
    expect(error.name).toBe('ZendeskError');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2]);
    expect(error.message).toContain(
      `may have been created, look them up before creating them again: 1-${BATCH_SIZE}`
    );
    expect(error.message).toContain(`not sent: ${BATCH_SIZE + 1}-${BATCH_SIZE + 2}`);
  });

  it('marks a record with duplicate job result indexes as possibly created', async () => {
    const { error } = await run(getNames(2), 'users', () => ({
      reply: () => ({ status: 200, body: { job_status: { id: 'job-dup', status: 'queued' } } }),
      answer: (_method, url) =>
        url.includes('job_statuses')
          ? {
              job_status: {
                id: 'job-dup',
                status: 'completed',
                results: [
                  { index: 0, id: 10, success: true },
                  { index: 0, id: 20, success: true },
                  { index: 1, id: 30, success: true },
                ],
              },
            }
          : {},
    }));
    expect(error.name).toBe('ZendeskError');
    expect(error.created).toEqual([{ record: 2, id: 30 }]);
    expect(error.not_created).toEqual([]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1'
    );
  });

  it('matches job results by position only when the list is complete and wholly unindexed', async () => {
    const { result, error } = await run(getNames(2), 'users', (zendesk) => ({
      reply: () => ({ status: 200, body: { job_status: { id: 'job-pos', status: 'queued' } } }),
      answer: (method, url) => {
        if (url.includes('job_statuses')) {
          return {
            job_status: {
              id: 'job-pos',
              status: 'completed',
              results: [
                { id: 1, success: true },
                { id: 2, success: true },
              ],
            },
          };
        }
        if (url.includes('show_many')) {
          return {
            users: [
              { id: 1, name: 'n1' },
              { id: 2, name: 'n2' },
            ],
          };
        }
        return zendesk.answer(method, url);
      },
    }));
    expect(error).toBeUndefined();
    expect(result.id).toEqual([1, 2]);
    expect(result.name).toEqual(['n1', 'n2']);
  });

  it('leaves records unconfirmed when an unindexed job result list is incomplete', async () => {
    const { error } = await run(getNames(2), 'users', () => ({
      reply: () => ({ status: 200, body: { job_status: { id: 'job-short', status: 'queued' } } }),
      answer: (_method, url) =>
        url.includes('job_statuses')
          ? {
              job_status: {
                id: 'job-short',
                status: 'completed',
                results: [{ id: 10, success: true }],
              },
            }
          : {},
    }));
    expect(error.name).toBe('ZendeskError');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1-2'
    );
  });

  it.each([
    ['a string index', [{ index: '0', id: 10, success: true }, { index: 1, id: 20, success: true }]],
    ['a null index', [{ index: null, id: 10, success: true }, { index: 1, id: 20, success: true }]],
    ['a missing index alongside an indexed result', [{ id: 10, success: true }, { index: 1, id: 20, success: true }]],
  ])('does not fall back to position for %s', async (_label, results) => {
    const { error } = await run(getNames(2), 'users', () => ({
      reply: () => ({ status: 200, body: { job_status: { id: 'job-bad-idx', status: 'queued' } } }),
      answer: (_method, url) =>
        url.includes('job_statuses')
          ? {
              job_status: {
                id: 'job-bad-idx',
                status: 'completed',
                results,
              },
            }
          : {},
    }));
    expect(error.name).toBe('ZendeskError');
    expect(error.created).toEqual([{ record: 2, id: 20 }]);
    expect(error.not_created).toEqual([]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1'
    );
  });

  it('reads back more than 500 created users in bounded show_many batches', async () => {
    const names = getNames(520);
    const { result, error, reads } = await run(names, 'users');
    expect(error).toBeUndefined();
    expect(result.name).toEqual(names);
    const showManyReads = reads.filter((read) => read.includes('show_many'));
    expect(showManyReads.length).toBeGreaterThanOrEqual(6);
    showManyReads.forEach((read) => {
      const ids = decodeURIComponent(/ids=([^&\s]*)/.exec(read)![1]).split(',');
      expect(ids.length).toBeLessThanOrEqual(BATCH_SIZE);
    });
  });
});

describe('Zendesk: creating several records of a custom object', () => {
  // all records are sent at the same time
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names, 'things');
    expectCreation(outcome, names, outcome.stored, Number.MAX_SAFE_INTEGER, 'id', false);
    if (outcome.error) {
      expect(outcome.error.message).toContain(
        `: RecordInvalid: Name: ${names.find(isRefused)} is not valid`
      );
    }
  });

  it('gives a record whose request got no answer as possibly created', async () => {
    const { error } = await run(getNames(1), 'things', () => ({ write: () => 'close' }));
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
  });

  it('marks a bodyless 204 custom-object answer as possibly created even with a sibling refusal', async () => {
    const { error } = await run(['n1', 'bad2'], 'things', () => ({
      write: (count) => (count === 1 ? 'bare 204' : 200),
    }));
    expect(error.name).toBe('ZendeskError');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([2]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1'
    );
  });

  it.each(['', '   '])(
    'marks a custom-object answer with a blank ID (%j) as possibly created',
    async (blankId) => {
      const { error } = await run(getNames(2), 'things', (zendesk) => ({
        reply: (method, url, body) => {
          if (url.includes('/custom_objects/things/records') && JSON.parse(body).custom_object_record?.name === 'n1') {
            return {
              status: 201,
              body: {
                custom_object_record: { id: blankId, name: 'n1', custom_object_fields: {} },
              },
            };
          }
          return zendesk.reply(method, url, body);
        },
      }));
      expect(error.name).toBe('ZendeskError');
      expect(error.created).toEqual([{ record: 2, id: '1' }]);
      expect(error.not_created).toEqual([]);
      expect(error.message).toContain('record 1: the answer does not give the ID of the record');
    }
  );
});

describe('Zendesk: server errors and the fields of the table', () => {
  it.each([
    ['users', 500, { error: 'InternalError', description: 'x' }],
    ['users', 503, { error: 'ServiceUnavailable' }],
    ['things', 500, { error: 'InternalError', description: 'x' }],
    ['things', 503, { error: 'ServiceUnavailable' }],
  ])(
    "gives the %s of a request with a server error in Zendesk's own form (%i) as possibly created",
    async (table, status, body) => {
      const { error } = await run(getNames(2), table, () => ({ reply: () => ({ status, body }) }));
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 1-2'
      );
      expect(error.message).not.toContain('refused');
      expect(error.not_created).toEqual([]);
    }
  );

  it.each(['users', 'things'])(
    'sends no %s if the fields of the table cannot be read',
    async (table) => {
      const { error, writes, stored } = await run(getNames(2), table, () => ({ read: () => 500 }));
      expect(writes).toEqual([]);
      expect(stored.names.size).toBe(0);
      expect(error.message).toMatch(
        new RegExp(
          `^No records were created in table ${table}: reading the fields of the table failed: `
        )
      );
    }
  );
});
