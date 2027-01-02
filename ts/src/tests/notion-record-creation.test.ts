// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

// the pause between groups of records does not slow the tests
jest.mock('../global/helpers', () => ({
  ...jest.requireActual('../global/helpers'),
  delay: jest.fn().mockResolvedValue(undefined),
}));

import { createNotionRecords } from '../apps/notion/helpers/record-based/create-records';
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

/** Notion creates three records at the same time, and no more after a group with a refused record */
const BATCH_SIZE = 3;
const context: any = { conn_opts: { token: 'invented' } };
const opts: any = { table: 'Tasks' };

const dataSource = {
  object: 'data_source',
  id: 'ds-1',
  title: [{ type: 'text', plain_text: 'Tasks', text: { content: 'Tasks' } }],
  properties: { Name: { id: 'title', name: 'Name', type: 'title', title: {} } },
};

/** The answer of the title search */
const answer = (_method: string, url: string) =>
  url.includes('/search')
    ? { object: 'list', results: [dataSource], has_more: false, next_cursor: null }
    : {};

/** The name of the record in a request that creates a page */
const getName = (body: string): string => JSON.parse(body).properties.Name.title[0].text.content;

/** Notion's answer: the page, or its error with the status 400 for a refused record */
const getReply = (stored: StoredRecords) => (_method: string, url: string, body: string) => {
  if (!url.includes('/pages')) {
    return undefined;
  }
  const name = getName(body);
  if (isRefused(name)) {
    return {
      status: 400,
      body: {
        object: 'error',
        status: 400,
        code: 'validation_error',
        message: `Name ${name} is not valid.`,
      },
    };
  }
  return {
    status: 200,
    body: {
      object: 'page',
      id: stored.add(name),
      created_time: '2027-01-02T10:00:00.000Z',
      last_edited_time: '2027-01-02T10:00:00.000Z',
      properties: {
        Name: {
          id: 'title',
          type: 'title',
          title: [{ plain_text: name, text: { content: name } }],
        },
      },
    },
  };
};

const run = async (scenario: IScenario, names: string[]) => {
  const outcome = await service.run({ answer, ...scenario }, () =>
    createNotionRecords(context, { Name: names }, opts)
  );
  return { ...outcome, error: outcome.error as any };
};

describe('Notion: creating several records', () => {
  it.each(getWriteCases(BATCH_SIZE))('%s', async (_name, names) => {
    const stored = new StoredRecords();
    const outcome = await run({ reply: getReply(stored) }, names);
    // the three records of a group are sent at the same time
    expectCreation(outcome, names, stored, BATCH_SIZE, 'id', false);
    if (outcome.error) {
      expect(outcome.error.name).toBe('NotionError');
      const first = names.find(isRefused);
      expect(outcome.error.message).toContain(`: Name ${first} is not valid.`);
    } else {
      // the names come back with the IDs
      expect(outcome.result.Name).toEqual(names);
    }
  });

  it('gives the records of a failed request with a server error as possibly created', async () => {
    const stored = new StoredRecords();
    const names = getNames(3);
    const { error } = await run(
      {
        reply: (method, url, body) =>
          getName(body) === 'n2'
            ? {
                status: 500,
                body: {
                  object: 'error',
                  status: 500,
                  code: 'internal_server_error',
                  message: 'Unexpected error.',
                },
              }
            : getReply(stored)(method, url, body),
      },
      names
    );
    expect(error.message).toBe(
      'Only 2 of 3 records were created in table "Tasks"; the first failure: record 2: Unexpected error.; may have ' +
        'been created, look them up before creating them again: 2; created (record = ID): 1 = 1, 3 = 2'
    );
    expect(error.created).toEqual([
      { record: 1, id: '1' },
      { record: 3, id: '2' },
    ]);
    expect(error.not_created).toEqual([]);
  });

  it('gives a record whose request ended with the status 408 as possibly created', async () => {
    const stored = new StoredRecords();
    const { error } = await run(
      {
        reply: (method, url, body) =>
          getName(body) === 'n2'
            ? {
                status: 408,
                body: {
                  object: 'error',
                  status: 408,
                  code: 'request_timeout',
                  message: 'Timed out.',
                },
              }
            : getReply(stored)(method, url, body),
      },
      getNames(3)
    );
    expect(error.message).toContain(
      '; may have been created, look them up before creating them again: 2; created (record = ID): 1 = 1, 3 = 2'
    );
    expect(error.not_created).toEqual([]);
  });

  it('gives the records of a request whose connection broke as possibly created, and sends no more', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await run(
      { write: (count) => (count === 4 ? 'close' : 200), reply: getReply(stored) },
      getNames(BATCH_SIZE * 2 + 1)
    );
    expect(writes).toHaveLength(BATCH_SIZE * 2);
    expect(error.message).toContain(
      'may have been created, look them up before creating them again: '
    );
    // the record whose request broke is in neither list; those of the later group were not sent
    expect(error.created).toHaveLength(BATCH_SIZE * 2 - 1);
    expect(error.not_created).toEqual([BATCH_SIZE * 2 + 1]);
  });

  it.each(['', '   '])(
    'gives a page with a blank ID (%j) as possibly created',
    async (blankId) => {
      const stored = new StoredRecords();
      const { error } = await run(
        {
          reply: (method, url, body) => {
            if (url.includes('/pages') && getName(body) === 'n1') {
              return {
                status: 200,
                body: {
                  object: 'page',
                  id: blankId,
                  created_time: '2027-01-02T10:00:00.000Z',
                  last_edited_time: '2027-01-02T10:00:00.000Z',
                  properties: {
                    Name: {
                      id: 'title',
                      type: 'title',
                      title: [{ plain_text: 'n1', text: { content: 'n1' } }],
                    },
                  },
                },
              };
            }
            return getReply(stored)(method, url, body);
          },
        },
        getNames(2)
      );
      expect(error.name).toBe('NotionError');
      expect(error.message).toContain('record 1: the answer does not give the ID of the record');
      expect(error.created).toEqual([{ record: 2, id: '1' }]);
      expect(error.not_created).toEqual([]);
    }
  );

  it('keeps all created IDs and sibling outcomes when converting a created page fails', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await run(
      {
        reply: (method, url, body) => {
          const reply = getReply(stored)(method, url, body);
          if (reply && url.includes('/pages') && getName(body) === 'n1') {
            const page = reply.body as any;
            return {
              status: 200,
              body: {
                ...page,
                properties: {
                  ...page.properties,
                  Notes: { id: 'notes', type: 'rich_text', rich_text: {} },
                },
              },
            };
          }
          return reply;
        },
      },
      ['n1', 'n2', 'bad3', 'n4']
    );
    expect(writes).toHaveLength(BATCH_SIZE);
    expect(error.name).toBe('NotionError');
    expect(error.message).toContain('afterwards:');
    expect(error.created).toHaveLength(2);
    expect(error.created.map(({ record }: any) => record)).toEqual([1, 2]);
    error.created.forEach(({ record, id }: any) => {
      expect(stored.names.get(String(id))).toBe(['n1', 'n2'][record - 1]);
    });
    expect(error.not_created).toEqual([3, 4]);
  });
});
