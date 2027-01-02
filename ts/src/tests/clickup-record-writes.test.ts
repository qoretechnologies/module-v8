// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createClickUpRecords } from '../apps/clickup/helpers/record-based/create-records';
import { expectCreation, getWriteCases, isRefused, StoredRecords } from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context = { conn_opts: { token: 'invented' } };
const options = { table: 'Team|Space|List' };

const create = async (names: string[], scenario: IScenario = {}) => {
  const stored = new StoredRecords();
  const outcome = await service.run(
    {
      answer: () => ({
        teams: [{ id: '1', name: 'Team' }],
        spaces: [{ id: '2', name: 'Space' }],
        lists: [{ id: '3', name: 'List' }],
        folders: [],
        fields: [],
      }),
      reply: (_method, _url, body) => {
        const name = JSON.parse(body).name;
        if (isRefused(name)) return { status: 422, body: { message: 'invalid name' } };
        const id = stored.add(name);

        return { status: 200, body: { id, name } };
      },
      ...scenario,
    },
    () => createClickUpRecords(context, { name: names }, options)
  );

  return { ...outcome, stored };
};

describe('ClickUp record creation', () => {
  it.each(getWriteCases(1))('%s', async (_label, names) => {
    const outcome = await create(names);
    expectCreation(outcome, names, outcome.stored, 1);
    if (outcome.error) expect(outcome.error.name).toBe('ClickUpError');
  });

  it('keeps the service reason for a refusal', async () => {
    const { error } = await create(['n1', 'bad2']);
    expect(error!.message).toContain('invalid name');
  });

  it('does not trust an ID in a server error', async () => {
    const { error } = await create(['n1', 'n2'], {
      reply: () => ({ status: 500, body: { id: '1', error: 'internal error' } }),
    });
    expect(error).toMatchObject({ created: [], not_created: [2] });
    expect(error!.message).toContain('may have been created');
  });

  it.each([408, 503, 'close', 'garble'] as const)(
    'leaves record 2 unconfirmed after %s',
    async (failure) => {
      const { error, writes } = await create(['n1', 'n2', 'n3'], {
        write: (n) => (n === 2 ? failure : 200),
      });
      expect(writes).toHaveLength(2);
      expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [3] });
      expect(error!.message).toContain(
        'may have been created, look them up before creating them again: 2'
      );
    }
  );
  it.each(
    [{}, { id: '' }, { id: {} }, { error: 'internal error' }, []].map((body) => [body] as const)
  )('leaves an invalid answer unconfirmed: %j', async (body) => {
    const { error, writes } = await create(['n1', 'n2'], { reply: () => ({ status: 200, body }) });
    expect(writes).toHaveLength(1);
    expect(error).toMatchObject({ created: [], not_created: [2] });
    expect(error!.message).toContain('may have been created');
  });
  it('keeps the task ID if converting its date fails', async () => {
    const { error } = await create(['n1', 'n2'], {
      reply: () => ({ status: 200, body: { id: '1', due_date: 'invalid' } }),
    });
    expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2] });
    expect(error!.message).toContain('afterwards');
  });
  it('reports the earlier task when the next name is missing', async () => {
    const { error, writes } = await create(['n1', '', 'n3']);
    expect(writes).toHaveLength(1);
    expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2, 3] });
  });

  it('keeps earlier task IDs when preparing a later task payload throws', async () => {
    const stored = new StoredRecords();
    const badDate = { toString: null, valueOf: null };
    const { error, writes } = await service.run(
      {
        answer: () => ({
          teams: [{ id: '1', name: 'Team' }],
          spaces: [{ id: '2', name: 'Space' }],
          lists: [{ id: '3', name: 'List' }],
          folders: [],
          fields: [],
        }),
        reply: (_method, _url, body) => {
          const name = JSON.parse(body).name;
          const id = stored.add(name);
          return { status: 200, body: { id, name } };
        },
      },
      () =>
        createClickUpRecords(
          context,
          { name: ['n1', 'n2', 'n3'], due_date: [null, badDate, null] },
          options
        )
    );
    expect(writes).toHaveLength(1);
    expect(error!.name).toBe('ClickUpError');
    expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2, 3] });
  });

  it('accepts a 1,000-character task ID and leaves a 1,001-character task ID unconfirmed', async () => {
    const okId = 't'.repeat(1000);
    const ok = await create(['n1'], {
      reply: () => ({ status: 200, body: { id: okId, name: 'n1' } }),
    });
    expect(ok.error).toBeUndefined();
    expect(ok.result.id).toEqual([okId]);

    const { error, writes } = await create(['n1', 'n2'], {
      reply: () => ({ status: 200, body: { id: 't'.repeat(1001), name: 'n1' } }),
    });
    expect(writes).toHaveLength(1);
    expect(error).toMatchObject({ created: [], not_created: [2] });
    expect(error!.message).toContain('may have been created');
  });
});
