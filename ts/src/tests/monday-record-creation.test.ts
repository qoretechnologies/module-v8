// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { CreateMondayRecord } from '../apps/monday/actions';
import { createMondayRecords } from '../apps/monday/helpers/record-based/create-records';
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

/** monday.com creates up to 20 items with one request */
const BATCH_SIZE = 20;
const context: any = { conn_opts: { token: 'invented' } };
const opts: any = { table: 'Tasks' };

/** The answers to the queries of the board and its columns; a query is sent as a POST request as well */
const answer = (_method: string, _url: string, body: string) =>
  body.includes('GetBoardColumns')
    ? {
        data: {
          boards: [{ columns: [{ id: 'name', title: 'Name', type: 'name', settings: '{}' }] }],
        },
      }
    : { data: { boards: [{ id: 'b1', name: 'Tasks', type: 'board' }] } };

/**
 * monday.com's answer to creating items: each item is a field of its own; a refused one is null, with an error whose
 * path is the field
 */
const getReply = (stored: StoredRecords) => (_method: string, _url: string, body: string) => {
  const { query, variables } = JSON.parse(body);
  if (!query.includes('mutation CreateItems')) {
    return undefined;
  }
  const data: Record<string, unknown> = {};
  const errors: object[] = [];
  Object.keys(variables)
    .filter((name) => name.startsWith('itemName'))
    .forEach((name) => {
      const alias = `createItem${name.slice(8)}`;
      const itemName: string = variables[name];
      if (isRefused(itemName)) {
        data[alias] = null;
        errors.push({
          message: `The name ${itemName} is not valid`,
          path: [alias],
          extensions: {
            code: 'ColumnValueException',
            error_data: { column_id: 'name', column_name: 'Name' },
          },
        });
      } else {
        data[alias] = {
          id: stored.add(itemName),
          name: itemName,
          column_values: [],
          created_at: '',
          updated_at: '',
        };
      }
    });
  return { status: 200, body: { data, ...(errors.length && { errors }), account_id: 1 } };
};

const run = async (
  names: string[],
  scenario: (stored: StoredRecords) => IScenario = () => ({})
) => {
  const stored = new StoredRecords();
  const outcome = await service.run({ answer, reply: getReply(stored), ...scenario(stored) }, () =>
    createMondayRecords(context, { name: names }, opts)
  );
  return { ...outcome, error: outcome.error as any, stored };
};

describe('monday.com: creating several items', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const outcome = await run(names);
    expectCreation(outcome, names, outcome.stored, BATCH_SIZE);
    if (outcome.error) {
      expect(outcome.error.name).toBe('MondayError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(
        `: The name ${first} is not valid (Column: Name - name)`
      );
    } else {
      expect(outcome.result.name).toEqual(names);
    }
  });

  it.each([
    ['null as data', { data: null }],
    ['an empty list as data', { data: [], account_id: 1 }],
    ['no data', {}],
  ])(
    'gives the items of a request that monday.com refused as a whole, with %s, as not created',
    async (_n, form) => {
      const { error } = await run(getNames(BATCH_SIZE + 2), (stored) => ({
        reply: (method, url, body) =>
          body.includes('mutation') && body.includes(`createItem${BATCH_SIZE}:`)
            ? {
                status: 200,
                body: {
                  ...form,
                  errors: [{ message: 'Complexity budget exhausted', extensions: { code: 'X' } }],
                },
              }
            : getReply(stored)(method, url, body),
      }));
      expect(error.message).toContain(
        `the first failure: record ${BATCH_SIZE + 1}: Complexity budget exhausted; ` +
          `refused: ${BATCH_SIZE + 1}-${BATCH_SIZE + 2}`
      );
      expect(error.created).toHaveLength(BATCH_SIZE);
      expect(error.not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2]);
    }
  );

  it('gives the items of a request that monday.com refused with an error status as not created', async () => {
    const { error } = await run(getNames(2), () => ({
      write: (count) => (count === 3 ? 401 : 200),
      answer: (method, url, body) =>
        body.includes('mutation')
          ? { error_message: 'Not Authenticated', status_code: 401 }
          : answer(method, url, body),
    }));
    expect(error.message).toContain('record 1: Not Authenticated; refused: 1-2');
    expect(error.not_created).toEqual([1, 2]);
  });

  it('gives the items of a request without an answer as possibly created', async () => {
    const { error } = await run(getNames(2), () => ({
      write: (count) => (count === 3 ? 'close' : 200),
    }));
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1-2'
    );
    expect(error.created).toEqual([]);
    expect(error.not_created).toEqual([]);
  });

  it('gives an item without a result and without an error of its own as possibly created', async () => {
    const { error } = await run(getNames(2), (stored) => ({
      reply: (method, url, body) => {
        const reply = getReply(stored)(method, url, body);
        if (reply) {
          delete (reply.body.data as Record<string, unknown>).createItem1;
        }
        return reply;
      },
    }));
    expect(error.message).toContain('record 2: the answer does not give the ID of the item');
    expect(error.created).toEqual([{ record: 1, id: '1' }]);
    expect(error.not_created).toEqual([]);
  });

  it('keeps an item whose field has an error in a part of it', async () => {
    const { result, error } = await run(getNames(1), (stored) => ({
      reply: (method, url, body) => {
        const reply = getReply(stored)(method, url, body);
        return (
          reply && {
            status: 200,
            body: { ...reply.body, errors: [{ message: 'x', path: ['createItem0', 'name'] }] },
          }
        );
      },
    }));
    expect(error).toBeUndefined();
    expect(result.id).toEqual(['1']);
  });

  it('refuses the item of the action "create record" with the error of the creation', async () => {
    const stored = new StoredRecords();
    const { error } = await service.run({ answer, reply: getReply(stored) }, () =>
      (CreateMondayRecord as any).api_function(
        { board_id: 'b1', column_values: { name: 'bad1' } },
        undefined,
        context
      )
    );
    expect((error as any).not_created).toEqual([1]);
    expect(error!.message).toContain('record 1: The name bad1 is not valid');
  });

  it.each(['', '   '])(
    'gives an item with a blank ID (%j) as possibly created',
    async (blankId) => {
      const { error } = await run(getNames(2), (stored) => ({
        reply: (method, url, body) => {
          const reply = getReply(stored)(method, url, body);
          if (reply) {
            (reply.body.data as Record<string, any>).createItem0.id = blankId;
          }
          return reply;
        },
      }));
      expect(error.name).toBe('MondayError');
      expect(error.message).toContain('record 1: the answer does not give the ID of the item');
      expect(error.created).toEqual([{ record: 2, id: '2' }]);
      expect(error.not_created).toEqual([]);
    }
  );

  it('keeps the created IDs when formatting a created item fails', async () => {
    const { error } = await run(getNames(2), (stored) => ({
      reply: (method, url, body) => {
        const reply = getReply(stored)(method, url, body);
        if (reply) {
          (reply.body.data as Record<string, any>).createItem0.column_values = [null];
        }
        return reply;
      },
    }));
    expect(error.name).toBe('MondayError');
    expect(error.message).toContain('All 2 records were created in table "Tasks"; afterwards:');
    expect(error.created).toEqual([
      { record: 1, id: '1' },
      { record: 2, id: '2' },
    ]);
    expect(error.not_created).toEqual([]);
  });

  it('keeps the created ID when formatting the item of the action "create record" fails', async () => {
    const stored = new StoredRecords();
    const { error } = await service.run(
      {
        answer,
        reply: (method, url, body) => {
          const reply = getReply(stored)(method, url, body);
          if (reply) {
            (reply.body.data as Record<string, any>).createItem0.column_values = [null];
          }
          return reply;
        },
      },
      () =>
        (CreateMondayRecord as any).api_function(
          { board_id: 'b1', column_values: { name: 'n1' } },
          undefined,
          context
        )
    );
    expect(error!.name).toBe('MondayError');
    expect(error!.message).toContain('All 1 records were created in table "b1"; afterwards:');
    expect((error as any).created).toEqual([{ record: 1, id: '1' }]);
    expect((error as any).not_created).toEqual([]);
  });
});

describe('monday.com: server errors', () => {
  const SERVER_ERROR = {
    error_code: 'INTERNAL_SERVER_ERROR',
    status_code: 500,
    error_message: 'Internal server error',
    error_data: {},
  };

  it.each([200, 500, 503])(
    "gives the items of a request with monday.com's server error (status %i) as possibly created",
    async (status) => {
      const { error } = await run(getNames(2), () => ({
        reply: (_method, _url, body) =>
          body.includes('mutation') ? { status, body: SERVER_ERROR } : undefined,
      }));
      expect(error.message).toContain(
        'may have been created, look them up before creating them again: 1-2'
      );
      expect(error.message).not.toContain('refused');
      expect(error.not_created).toEqual([]);
    }
  );

  it('gives the items of a request with a server error in the list of errors as possibly created', async () => {
    const { error } = await run(getNames(2), () => ({
      reply: (_method, _url, body) =>
        body.includes('mutation')
          ? {
              status: 200,
              body: {
                data: null,
                errors: [
                  {
                    message: 'Internal server error',
                    extensions: { code: 'INTERNAL_SERVER_ERROR' },
                  },
                ],
              },
            }
          : undefined,
    }));
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: 1-2'
    );
    expect(error.not_created).toEqual([]);
  });

  it('gives an item with a server error of its own as possibly created, and the others as they are', async () => {
    const { error } = await run(getNames(3), (stored) => ({
      reply: (method, url, body) => {
        const answer = getReply(stored)(method, url, body);
        if (!answer) {
          return undefined;
        }
        const { data } = answer.body as any;
        data.createItem1 = null;
        return {
          status: 200,
          body: {
            data,
            errors: [
              {
                message: 'Internal server error',
                path: ['createItem1'],
                extensions: { code: 'INTERNAL_SERVER_ERROR', status_code: 500 },
              },
            ],
          },
        };
      },
    }));
    expect(error.message).toContain(
      'the first failure: record 2: Internal server error; may have been created, look them up before creating ' +
        'them again: 2'
    );
    expect(error.created.map(({ record }: { record: number }) => record)).toEqual([1, 3]);
    expect(error.not_created).toEqual([]);
  });

  it('gives the items of a request that monday.com refused with an error status as not created', async () => {
    const { error } = await run(getNames(2), () => ({
      reply: (_method, _url, body) =>
        body.includes('mutation')
          ? { status: 401, body: { errors: [{ message: 'Not Authenticated' }] } }
          : undefined,
    }));
    expect(error.message).toContain('record 1: Not Authenticated; refused: 1-2');
    expect(error.not_created).toEqual([1, 2]);
  });

  it('keeps earlier batch IDs when serializing a later item fails', async () => {
    const stored = new StoredRecords();
    const names = getNames(BATCH_SIZE + 2);
    const badValues: unknown[] = names.map(() => 'ok');
    badValues[BATCH_SIZE] = BigInt(1);
    const { error } = await service.run(
      {
        answer: (_method, _url, body) =>
          body.includes('GetBoardColumns')
            ? {
                data: {
                  boards: [
                    {
                      columns: [
                        { id: 'name', title: 'Name', type: 'name', settings: '{}' },
                        { id: 'extra', title: 'Extra', type: 'text', settings: '{}' },
                      ],
                    },
                  ],
                },
              }
            : answer(_method, _url, body),
        reply: getReply(stored),
      },
      () => createMondayRecords(context, { name: names, extra: badValues }, opts)
    );
    expect(error!.name).toBe('MondayError');
    expect((error as any).created).toHaveLength(BATCH_SIZE);
    expect((error as any).not_created).toEqual([BATCH_SIZE + 1, BATCH_SIZE + 2]);
  });
});
