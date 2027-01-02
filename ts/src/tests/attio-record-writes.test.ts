// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { EQoreRecordBasedAppErrorCodes } from '@qoretechnologies/ts-toolkit';
import { createAttioRecords } from '../apps/attio/helpers/record-based/create-records';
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

/** Attio creates one record per POST request */
const BATCH_SIZE = 1;
const context: any = { conn_opts: { token: 'invented' } };
const objectOpts: any = { table: 'people' };
const listOpts: any = { table: 'pipeline [list]' };

const answer = (_method: string, url: string) => {
  if (url.includes('/attributes')) {
    return {
      data: [{ api_slug: 'name', is_multiselect: false }],
    };
  }
  return {};
};

const getReply = (stored: StoredRecords) => (_method: string, url: string, body: string) => {
  const isList = url.includes('/lists/pipeline/entries');
  if (!isList && !url.includes('/objects/people/records')) {
    return undefined;
  }
  const name: string = JSON.parse(body).data?.values?.name;
  if (isRefused(name)) {
    if (name.startsWith('bad-duplicate')) {
      return {
        status: 409,
        body: {
          status_code: 409,
          type: 'invalid_request_error',
          code: 'uniqueness_conflict',
          message: `Record with name ${name} already exists`,
        },
      };
    }
    return {
      status: 400,
      body: {
        status_code: 400,
        type: 'invalid_request_error',
        code: 'validation_type',
        message: `Invalid value for attribute name: ${name}`,
      },
    };
  }
  const id = stored.add(name);
  const valueEntry = [{ value: name, attribute_type: 'text' }];
  return {
    status: 200,
    body: {
      data: isList
        ? {
            id: { workspace_id: 'ws1', list_id: 'list1', entry_id: id },
            parent_record_id: 'rec-parent',
            parent_object: 'people',
            created_at: '2026-01-02T10:00:00.000Z',
            entry_values: { name: valueEntry },
          }
        : {
            id: { workspace_id: 'ws1', object_id: 'obj1', record_id: id },
            created_at: '2026-01-02T10:00:00.000Z',
            values: { name: valueEntry },
          },
    },
  };
};

const run = async (
  names: string[],
  scenario: (stored: StoredRecords) => IScenario = () => ({}),
  opts = objectOpts
) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ answer, reply: getReply(stored), ...scenario(stored) }, () =>
    createAttioRecords(context, { name: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('Attio: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('AttioError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(`: Invalid value for attribute name: ${first}`);
      expect(outcome.error.errorCode).toBeUndefined();
      // no attributes readback after a failed creation
      expect(outcome.reads.filter((read) => read.includes('/attributes'))).toEqual([]);
    } else {
      expect(outcome.result.name).toEqual(names);
    }
  });

  it('extracts entry_id for list entries and reports partial creation accurately', async () => {
    const ok = await run(getNames(2), undefined, listOpts);
    expectCreation(ok, getNames(2), ok.stored, BATCH_SIZE);
    expect(ok.result.name).toEqual(['n1', 'n2']);

    const partial = await run(['n1', 'bad2', 'n3'], undefined, listOpts);
    expectCreation(partial, ['n1', 'bad2', 'n3'], partial.stored, BATCH_SIZE);
    expect(partial.error.created).toEqual([{ record: 1, id: '1' }]);
    expect(partial.error.not_created).toEqual([2, 3]);
  });

  it('sets the duplicate error code on uniqueness_conflict while keeping created and not_created', async () => {
    const { error, writes } = await run(['n1', 'bad-duplicate2', 'n3']);
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('AttioError');
    expect(error.errorCode).toBe(EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD);
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
    expect(error.message).toContain('record 2: Record with name bad-duplicate2 already exists');
  });

  it('preserves DUPLICATE-RECORD when a 409 body contains only { code: "uniqueness_conflict" }', async () => {
    const { error, writes } = await run(getNames(3), (stored) => ({
      reply: (method, url, body) =>
        url.includes('/objects/people/records') && JSON.parse(body).data?.values?.name === 'n2'
          ? { status: 409, body: { code: 'uniqueness_conflict' } }
          : getReply(stored)(method, url, body),
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('AttioError');
    expect(error.errorCode).toBe(EQoreRecordBasedAppErrorCodes.DUPLICATE_RECORD);
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
    expect(error.message).toContain('record 2: uniqueness_conflict; refused: 2; not sent: 3');
  });

  it('gives a record refused with HTTP 403 and later unsent records as not created', async () => {
    const { error, writes } = await run(getNames(3), (stored) => ({
      write: (count) => (count === 2 ? 403 : 200),
      reply: getReply(stored),
      answer: (method, url) =>
        method === 'POST'
          ? {
              status_code: 403,
              type: 'auth_error',
              code: 'unauthorized',
              message: 'Missing write scope for this object',
            }
          : answer(method, url),
    }));
    expect(writes).toHaveLength(2);
    expect(error.name).toBe('AttioError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([2, 3]);
    expect(error.message).toContain(
      'the first failure: record 2: Missing write scope for this object; refused: 2; not sent: 3'
    );
  });

  it.each([
    [
      'an internal server error',
      500,
      {
        status_code: 500,
        type: 'server_error',
        code: 'internal_server_error',
        message: 'Internal server error',
      },
      undefined,
    ],
    ['a non-JSON gateway error', 502, undefined, '<html>Bad gateway</html>'],
    // server errors in Attio's own form without a status or a type that a list knows: the status decides
    ['an error without status_code (500)', 500, { type: 'x', code: 'y', message: 'z' }, undefined],
    ['an error without status_code (503)', 503, { type: 'x', code: 'y', message: 'z' }, undefined],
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
      expect(error.name).toBe('AttioError');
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
    expect(error.name).toBe('AttioError');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([3]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
  });

  it.each([
    ['an answer with no data object', {}],
    [
      'an answer whose record has no record_id',
      { data: { id: { workspace_id: 'ws1' }, values: {} } },
    ],
    [
      'an answer whose record has a blank record_id',
      { data: { id: { workspace_id: 'ws1', record_id: '   ' }, values: {} } },
    ],
  ])(
    'gives a record whose 200 reply is %s as possibly created, and sends no more',
    async (_label, badBody) => {
      const { error, writes } = await run(getNames(3), (stored) => ({
        reply: (method, url, body) =>
          url.includes('/objects/people/records') && JSON.parse(body).data?.values?.name === 'n2'
            ? { status: 200, body: badBody }
            : getReply(stored)(method, url, body),
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('AttioError');
      expect(error.created).toEqual([{ record: 1, id: '1' }]);
      expect(error.not_created).toEqual([3]);
      expect(error.message).toContain('record 2: the answer does not give the ID of the record');
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
    }
  );

  it('gives every record as created if reading attributes to format them fails afterwards', async () => {
    const { error, stored } = await run(getNames(2), (stored) => ({
      read: () => 500,
      answer,
      reply: getReply(stored),
    }));
    expect(stored.names.size).toBe(2);
    expect(error.name).toBe('AttioError');
    expect(error.message).toMatch(
      /^All 2 records were created in table "people"; afterwards: formatting the created records failed: .*; created \(record = ID\): 1 = 1, 2 = 2$/
    );
    expect(error.created).toEqual([
      { record: 1, id: '1' },
      { record: 2, id: '2' },
    ]);
    expect(error.not_created).toEqual([]);
  });
});
