// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createActiveCampaignRecords } from '../apps/active-campaign/helpers/record-based/create-records';
import { ActiveCampaignRecordError } from '../apps/active-campaign/helpers/record-based/constants';
import { expectCreation, getWriteCases, isRefused, StoredRecords } from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context = { conn_opts: { token: 'invented', instance_url: 'https://example.invalid' } };
const opts = { table: 'Deals' };

const create = async (
  names: string[],
  scenario: IScenario = {},
  extra: Record<string, string[]> = {}
) => {
  const stored = new StoredRecords();
  const outcome = await service.run(
    {
      reply: (method, url, body) => {
        if (method !== 'POST' || url.includes('/dealCustomFieldData')) return undefined;
        const name = JSON.parse(body).deal.title;
        if (isRefused(name)) return { status: 422, body: { errors: [{ title: 'invalid deal' }] } };
        const id = stored.add(name);

        return { status: 200, body: { deal: { id, title: name } } };
      },
      ...scenario,
    },
    () =>
      createActiveCampaignRecords(
        context as Parameters<typeof createActiveCampaignRecords>[0],
        { title: names, ...extra },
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
  expect(error).toBeInstanceOf(ActiveCampaignRecordError);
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

it.each([{}, { deal: { title: 'item' } }, { deal: { id: [] } }, { deal: { id: '' } }])(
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
    { cf_7: ['small', 'large'] }
  );
  expect(writes).toHaveLength(2);
  expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2] });
  expect(error?.message).toContain('afterwards:');
});

it.each([
  ['Contacts', 'contact', 'email', 'example@example.invalid'],
  ['Accounts', 'account', 'name', 'example'],
])('sends inline fields to %s and keeps the returned ID', async (table, entity, field, value) => {
  const { result, error, writes } = await service.run(
    {
      reply: (method, url, body) => ({
        status: method === 'POST' && url === '/api/3/' + table.toLowerCase() ? 201 : 400,
        body: { [entity]: { ...JSON.parse(body)[entity], id: '8' } },
      }),
    },
    () =>
      createActiveCampaignRecords(
        context as Parameters<typeof createActiveCampaignRecords>[0],
        { [field]: [value], cf_7: ['small'] },
        { table }
      )
  );
  expect(error).toBeUndefined();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('"fields":[{"customFieldId":"7","fieldValue":"small"}]');
  expect(result).toMatchObject({ id: ['8'], [field]: [value] });
});
