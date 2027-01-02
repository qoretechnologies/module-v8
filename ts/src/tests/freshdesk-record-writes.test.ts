// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createFreshdeskRecords } from '../apps/freshdesk/helpers/record-based/create-records';
import { ConnectionOptionError } from '../global/helpers/connection-option-error';
import { expectCreation, getWriteCases, isRefused, StoredRecords } from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context = { conn_opts: { token: 'invented', subdomain: 'sample' } };
const options = { table: 'Tickets' };

const create = async (names: string[], scenario: IScenario = {}) => {
  const stored = new StoredRecords();
  const outcome = await service.run(
    {
      reply: (_method, _url, body) => {
        const name = JSON.parse(body).subject;
        if (isRefused(name)) return { status: 422, body: { message: 'invalid name' } };
        const id = stored.add(name);

        return { status: 201, body: { id: Number(id), subject: name } };
      },
      ...scenario,
    },
    () => createFreshdeskRecords(context, { subject: names }, options)
  );

  return { ...outcome, stored };
};

describe('Freshdesk record creation', () => {
  it('rejects an invalid subdomain before sending any record', async () => {
    const invalid = { conn_opts: { ...context.conn_opts, subdomain: 'invalid host' } };
    const { error, writes } = await service.run({}, () =>
      createFreshdeskRecords(invalid, { subject: ['n1', 'n2'] }, options)
    );
    expect(writes).toHaveLength(0);
    expect(error).toBeInstanceOf(ConnectionOptionError);
    expect(error!.message).not.toContain('may have been created');
  });

  it.each(getWriteCases(1))('%s', async (_label, names) => {
    const outcome = await create(names);
    expectCreation(outcome, names, outcome.stored, 1);
    if (outcome.error) expect(outcome.error.name).toBe('FreshdeskRecordError');
  });

  it('keeps the service reason for a refusal', async () => {
    const { error } = await create(['n1', 'bad2']);
    expect(error!.message).toContain('invalid name');
  });

  it('does not trust an ID in a server error', async () => {
    const { error } = await create(['n1', 'n2'], {
      reply: () => ({ status: 500, body: { id: 1, error: 'internal error' } }),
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
      expect(error).toMatchObject({ created: [{ record: 1, id: 1 }], not_created: [3] });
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

  it('keeps earlier record IDs when preparing a later record fails', async () => {
    const stored = new StoredRecords();
    const { error, writes } = await service.run(
      {
        reply: (_method, _url, body) => {
          const name = JSON.parse(body).subject;
          const id = stored.add(name);
          return { status: 201, body: { id: Number(id), subject: name } };
        },
      },
      () =>
        createFreshdeskRecords(
          context,
          { subject: ['n1', BigInt(2) as unknown as string, 'n3'] },
          options
        )
    );
    expect(writes).toHaveLength(1);
    expect(error!.name).toBe('FreshdeskRecordError');
    expect(error).toMatchObject({ created: [{ record: 1, id: 1 }], not_created: [2, 3] });
  });
});
