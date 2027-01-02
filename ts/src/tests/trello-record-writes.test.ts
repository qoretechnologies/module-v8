// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createTrelloRecords } from '../apps/trello/helpers/record-based/create-records';
import { TrelloRecordError } from '../apps/trello/helpers/record-based/constants';
import { expectCreation, getWriteCases, isRefused, StoredRecords } from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context = { conn_opts: { token: 'invented', key: 'invented' } };
const opts = { table: 'Board|List' };

const create = async (
  names: string[],
  scenario: IScenario = {},
  extra: Record<string, string[]> = {}
) => {
  const stored = new StoredRecords();
  const answer = (method: string, url: string, body: string) => {
    if (url.includes('/members/me/boards')) return [{ id: 'b', name: 'Board' }];
    if (url.includes('/boards/b/lists')) return [{ id: 'l', name: 'List' }];
    if (url.includes('/customFields')) return [{ id: 'field', name: 'Size', type: 'text' }];
    if (scenario.answer) return scenario.answer(method, url, body);
    const id = url.match(/cards\/(\d+)/)?.[1];

    return id ? { id, name: stored.names.get(id) } : {};
  };
  const outcome = await service.run(
    {
      reply: (method, url) => {
        if (method !== 'POST' || !url.includes('/cards')) return undefined;
        const name = new URL(url, 'http://example.invalid').searchParams.get('name')!;
        if (isRefused(name)) return { status: 400, body: { message: 'invalid card' } };
        const id = stored.add(name);

        return { status: 200, body: { id, name } };
      },
      ...scenario,
      answer,
    },
    () =>
      createTrelloRecords(
        context as Parameters<typeof createTrelloRecords>[0],
        { name: names, ...extra },
        opts
      )
  );

  return { ...outcome, stored };
};

it.each(getWriteCases(1))('%s', async (_label, names) => {
  const outcome = await create(names);
  expectCreation(outcome, names, outcome.stored, 1);
  const first = names.findIndex(isRefused);
  expect(outcome.writes).toHaveLength(first < 0 ? names.length : first + 1);
});

it('keeps earlier IDs when the next request is refused', async () => {
  const { error, writes } = await create(['first', 'second', 'third'], {
    write: (n) => (n === 2 ? 400 : 200),
  });
  expect(writes).toHaveLength(2);
  expect(error).toBeInstanceOf(TrelloRecordError);
  expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2, 3] });
  expect(error?.message).toContain('refused: 2');
});

it.each([500, 408, 'garble', 'close', 'empty'] as const)(
  'leaves record 2 uncertain after %s',
  async (status) => {
    const { error, writes } = await create(['first', 'second', 'third'], {
      write: (n) => (n === 2 ? status : 200),
    });
    expect(writes).toHaveLength(2);
    expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [3] });
    expect(error?.message).toContain(
      'may have been created, look them up before creating them again: 2'
    );
  }
);

it.each([{}, { name: 'item' }, { id: [] }, { id: '' }])(
  'does not claim a creation or refusal for %j',
  async (body) => {
    const { error, writes } = await create(['item', 'unsent'], {
      reply: () => ({ status: 200, body }),
    });
    expect(writes).toHaveLength(1);
    expect(error).toMatchObject({ created: [], not_created: [2] });
    expect(error?.message).toContain('may have been created');
  }
);

it('keeps the ID when writing a custom field fails', async () => {
  const { error, writes } = await create(
    ['first', 'second'],
    { write: (n) => (n === 2 ? 500 : 200) },
    { cf_Size: ['small', 'large'] }
  );
  expect(writes).toHaveLength(2);
  expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2] });
  expect(error?.message).toContain('afterwards:');
});

it('keeps the created card when reading it back fails', async () => {
  const { error, writes } = await create(['first'], { answer: () => ({}) });
  expect(writes).toHaveLength(1);
  expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [] });
  expect(error?.message).toContain('afterwards:');
});
