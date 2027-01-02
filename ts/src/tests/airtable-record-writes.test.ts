// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createAirtableRecords } from '../apps/airtable/helpers/record-based/create-records';
import {
  expectCreation,
  getFirstFailingBatch,
  getNames,
  getWriteCases,
  isRefused,
  StoredRecords,
} from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

/** Airtable creates up to 10 records per atomic POST request */
const BATCH_SIZE = 10;
const context: any = { conn_opts: { token: 'invented' } };
const opts: any = { table: 'Base/Tasks' };

const answer = (_method: string, url: string) => {
  if (url.includes('/v0/meta/bases/app1/tables')) {
    return { tables: [{ id: 'tbl1', name: 'Tasks', primaryFieldId: 'fld1', fields: [] }] };
  }
  if (url.includes('/v0/meta/bases')) {
    return { bases: [{ id: 'app1', name: 'Base', permissionLevel: 'create' }] };
  }
  return {};
};

/**
 * Airtable's atomic batch create: if any record in the batch is invalid, Airtable refuses the entire batch with HTTP
 * 422 and creates none of the batch's records.
 */
const getReply = (stored: StoredRecords) => (_method: string, url: string, body: string) => {
  if (!url.includes('/v0/app1/tbl1')) {
    return undefined;
  }
  const records: { fields: { Name: string } }[] = JSON.parse(body).records;
  const bad = records.find(({ fields }) => isRefused(fields.Name));
  if (bad) {
    return {
      status: 422,
      body: {
        error: {
          type: 'INVALID_VALUE_FOR_COLUMN',
          message: `Field "Name" cannot accept the provided value ${bad.fields.Name}`,
        },
      },
    };
  }
  return {
    status: 200,
    body: {
      records: records.map(({ fields }) => ({
        id: stored.add(fields.Name),
        createdTime: '2026-01-02T10:00:00.000Z',
        fields,
      })),
    },
  };
};

const run = async (
  names: string[],
  scenario: (stored: StoredRecords) => IScenario = () => ({})
) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ answer, reply: getReply(stored), ...scenario(stored) }, () =>
    createAirtableRecords(context, { Name: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('Airtable: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    const failingBatch = getFirstFailingBatch(names, BATCH_SIZE);

    if (!failingBatch.length) {
      expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
      expect(outcome.result.Name).toEqual(names);
      expect(outcome.writes).toHaveLength(Math.ceil(names.length / BATCH_SIZE));
      return;
    }

    // Airtable batch create is atomic: batches before the failing batch succeed, the failing batch is refused as a
    // whole, and no later batch is sent.
    const priorCount = failingBatch[0] - 1;
    expect(outcome.result).toBeUndefined();
    expect(outcome.error).toBeInstanceOf(Error);
    expect(outcome.error.name).toBe('AirtableError');
    expect(outcome.writes).toHaveLength(
      Math.ceil(failingBatch[failingBatch.length - 1] / BATCH_SIZE)
    );
    expect([...outcome.stored.names.values()]).toEqual(names.slice(0, priorCount));

    const created: { record: number; id: unknown }[] = outcome.error.created;
    expect(created.map(({ record }) => record)).toEqual(
      Array.from({ length: priorCount }, (_, i) => i + 1)
    );
    created.forEach(({ record, id }) =>
      expect(outcome.stored.names.get(String(id))).toBe(names[record - 1])
    );

    expect(outcome.error.not_created).toEqual(
      Array.from({ length: names.length - priorCount }, (_, i) => priorCount + i + 1)
    );
    const firstBad = names.find(isRefused);
    expect(outcome.error.message).toContain(
      `the first failure: record ${failingBatch[0]}: Field "Name" cannot accept the provided value ${firstBad}`
    );
  });

  it('sends no batch after a refused middle batch and puts unsent batches in not_created', async () => {
    const names = getNames(BATCH_SIZE * 2 + 3, [BATCH_SIZE + 2]);
    const outcome = await run(names);
    expect(outcome.writes).toHaveLength(2);
    expect(outcome.error.created).toHaveLength(BATCH_SIZE);
    expect(outcome.error.not_created).toEqual(
      Array.from({ length: BATCH_SIZE + 3 }, (_, i) => BATCH_SIZE + i + 1)
    );
    expect(outcome.error.message).toContain('; refused: 11-20; not sent: 21-23;');
  });

  it('gives all records of a request refused with a 4xx error as not created', async () => {
    const names = getNames(BATCH_SIZE + 2);
    const { error } = await run(names, (stored) => ({
      write: (count) => (count === 2 ? 403 : 200),
      reply: getReply(stored),
      answer: (method, url) =>
        method === 'POST'
          ? {
              error: {
                type: 'INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND',
                message: 'Invalid permissions, or the requested model was not found.',
              },
            }
          : answer(method, url),
    }));
    expect(error.name).toBe('AirtableError');
    expect(error.message).toContain(
      'the first failure: record 11: Invalid permissions, or the requested model was not found.; refused: 11-12'
    );
    expect(error.created).toHaveLength(BATCH_SIZE);
    expect(error.not_created).toEqual([11, 12]);
  });

  it('treats a string error like NOT_FOUND as a whole-request refusal', async () => {
    const { error } = await run(getNames(2), () => ({
      reply: () => ({ status: 404, body: { error: 'NOT_FOUND' } }),
    }));
    expect(error.name).toBe('AirtableError');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([1, 2]);
    expect(error.message).toContain('record 1: NOT_FOUND; refused: 1-2');
  });

  it.each([
    [
      'an internal server error',
      500,
      { error: { type: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' } },
      undefined,
    ],
    ['a non-JSON gateway error', 502, undefined, '<html>Bad gateway</html>'],
    // server errors in Airtable's own form with a type that no list knows: the status decides
    [
      'an unexpected error (500)',
      500,
      { error: { type: 'UNEXPECTED_ERROR', message: 'An unexpected error occurred' } },
      undefined,
    ],
    ['a string error (503)', 503, { error: 'SERVICE_TEMPORARILY_UNAVAILABLE' }, undefined],
    ['a string error (504)', 504, { error: 'TIMED_OUT' }, undefined],
  ])(
    'gives no record of a batch that ended with %s as created or not created',
    async (_label, status, body, errorPage) => {
      const names = getNames(BATCH_SIZE * 2 + 2);
      const { error, writes } = await run(names, (stored) => ({
        write: (count) => (count === 2 ? status : 200),
        reply: getReply(stored),
        answer: (method, url) => (method === 'POST' && body ? body : answer(method, url)),
        ...(errorPage && { errorPage }),
      }));
      expect(writes).toHaveLength(2);
      expect(error.name).toBe('AirtableError');
      expect(error.created).toHaveLength(BATCH_SIZE);
      expect(error.not_created).toEqual([BATCH_SIZE * 2 + 1, BATCH_SIZE * 2 + 2]);
      expect(error.message).toContain(
        `may have been created, look them up before creating them again: ${BATCH_SIZE + 1}-${BATCH_SIZE * 2}`
      );
    }
  );

  it('gives a batch whose connection broke as possibly created, and sends no later batch', async () => {
    const names = getNames(BATCH_SIZE * 2 + 2);
    const { error, writes } = await run(names, (stored) => ({
      write: (count) => (count === 2 ? 'close' : 200),
      reply: getReply(stored),
    }));
    expect(writes).toHaveLength(2);
    expect(error.created).toHaveLength(BATCH_SIZE);
    expect(error.not_created).toEqual([BATCH_SIZE * 2 + 1, BATCH_SIZE * 2 + 2]);
    expect(error.message).toContain(
      `may have been created, look them up before creating them again: ${BATCH_SIZE + 1}-${BATCH_SIZE * 2}`
    );
  });

  it('gives no record as created or not created if the answer does not match the batch length', async () => {
    const { error } = await run(getNames(3), () => ({
      reply: () => ({
        status: 200,
        body: { records: [{ id: 'rec1', createdTime: '2026-01-02T10:00:00.000Z', fields: {} }] },
      }),
    }));
    expect(error.message).toContain('record 1: the answer does not have a result for each record');
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1-3'
    );
  });

  it('gives an entry without an ID as possibly created while preserving confirmed IDs', async () => {
    const { error, writes } = await run(getNames(BATCH_SIZE + 2), () => ({
      reply: (_method, _url, body) => {
        const recs = JSON.parse(body).records;
        return {
          status: 200,
          body: {
            records: recs.map(({ fields }: any, i: number) =>
              i === 1
                ? { createdTime: '2026-01-02T10:00:00.000Z', fields }
                : { id: `rec${i + 1}`, createdTime: '2026-01-02T10:00:00.000Z', fields }
            ),
          },
        };
      },
    }));
    expect(writes).toHaveLength(1);
    expect(error.created).toHaveLength(BATCH_SIZE - 1);
    expect(error.created.some(({ record }: any) => record === 2)).toBe(false);
    expect(error.not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2]);
    expect(error.message).toContain('record 2: the answer does not give the ID of the record');
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
  });

  it('gives an entry with a blank ID as possibly created while preserving confirmed IDs', async () => {
    const { error, writes } = await run(getNames(2), () => ({
      reply: () => ({
        status: 200,
        body: {
          records: [
            { id: 'rec1', createdTime: '2026-01-02T10:00:00.000Z', fields: { Name: 'n1' } },
            { id: '   ', createdTime: '2026-01-02T10:00:00.000Z', fields: { Name: 'n2' } },
          ],
        },
      }),
    }));
    expect(writes).toHaveLength(1);
    expect(error.created).toEqual([{ record: 1, id: 'rec1' }]);
    expect(error.not_created).toEqual([]);
    expect(error.message).toContain('record 2: the answer does not give the ID of the record');
  });
});
