// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createPipedriveRecords } from '../apps/pipedrive/helpers/record-based/create-records';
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

/** Pipedrive creates one record with a request, and no record is sent after one that was not created */
const BATCH_SIZE = 1;
const context: any = { conn_opts: { token: 'invented' } };
const opts: any = { table: 'persons' };

/** Pipedrive's answer: the created person, or its error form with the status 400 */
const getReply = (stored: StoredRecords) => (_method: string, _url: string, body: string) => {
  const { name } = JSON.parse(body);
  return isRefused(name)
    ? {
        status: 400,
        body: {
          success: false,
          error: 'Bad request',
          error_info: `The name ${name} is not valid.`,
        },
      }
    : { status: 201, body: { success: true, data: { id: Number(stored.add(name)), name } } };
};

const run = async (
  names: string[],
  scenario: (stored: StoredRecords) => IScenario = () => ({})
) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ reply: getReply(stored), ...scenario(stored) }, () =>
    createPipedriveRecords(context, { name: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('Pipedrive: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('PipedriveError');
      expect(outcome.error.message).toContain(
        `: Bad request: The name ${names.find(isRefused)} is not valid.`
      );
    } else {
      expect(outcome.result.name).toEqual(names);
    }
  });

  it.each([
    ['a server error', 500],
    ['a broken connection', 'close' as const],
  ])(
    'gives the record of a request that ended with %s as possibly created',
    async (_name, outcome) => {
      const { error, writes } = await run(getNames(3), () => ({
        write: (count) => (count === 2 ? outcome : 200),
      }));
      // no record is sent after it
      expect(writes).toHaveLength(2);
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
      expect(error.created).toEqual([{ record: 1, id: 1 }]);
      expect(error.not_created).toEqual([3]);
    }
  );

  it.each([500, 503])(
    "gives a record whose request got a server error in Pipedrive's own form (%i) as possibly created",
    async (status) => {
      const { error, writes } = await run(getNames(2), () => ({
        reply: () => ({ status, body: { success: false, error: 'Internal server error' } }),
      }));
      expect(writes).toHaveLength(1);
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 1'
      );
      expect(error.message).not.toContain('refused');
      expect(error.not_created).toEqual([2]);
    }
  );

  it('gives a record whose answer has no ID as possibly created', async () => {
    const { error } = await run(getNames(1), () => ({
      reply: () => ({ status: 201, body: { success: true, data: { name: 'n1' } } }),
    }));
    expect(error.message).toContain('record 1: the answer does not give the ID of the record');
    expect(error.not_created).toEqual([]);
  });

  it.each(['', '   '])(
    'gives a record whose answer has a blank ID (%j) as possibly created',
    async (blankId) => {
      const { error, writes } = await run(getNames(2), () => ({
        reply: () => ({
          status: 201,
          body: { success: true, data: { id: blankId, name: 'n1' } },
        }),
      }));
      expect(writes).toHaveLength(1);
      expect(error.name).toBe('PipedriveError');
      expect(error.message).toContain('record 1: the answer does not give the ID of the record');
      expect(error.created).toEqual([]);
      expect(error.not_created).toEqual([2]);
    }
  );
});
