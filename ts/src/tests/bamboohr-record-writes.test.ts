// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { createBambooHRRecords } from '../apps/bamboohr/helpers/record-based/create-records';
import { expectCreation, getWriteCases, isRefused, StoredRecords } from './helpers/record-writes';
import { IScenario, StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());

const context = { conn_opts: { token: 'invented', company_domain: 'sample' } };
const options = { table: 'Employees' };

const create = async (names: string[], scenario: IScenario = {}) => {
  const stored = new StoredRecords();
  const headers: Record<string, string> = {};
  const outcome = await service.run(
    {
      headers,
      answer: (_method, url) => {
        if (url.includes('meta/fields')) return [{ id: 1, alias: 'firstName', name: 'First name' }];
        const id = url.split('?')[0].split('/').pop()!;

        return { id, firstName: stored.names.get(id) };
      },
      reply: (_method, _url, body) => {
        const name = JSON.parse(body).firstName;
        if (isRefused(name)) return { status: 422, body: { message: 'invalid name' } };
        const id = stored.add(name);
        headers.location = '/employees/' + id;

        return { status: 201, body: {} };
      },
      ...scenario,
    },
    () => createBambooHRRecords(context, { firstName: names }, options)
  );

  return { ...outcome, stored };
};

describe('BambooHR record creation', () => {
  it.each(getWriteCases(1))('%s', async (_label, names) => {
    const outcome = await create(names);
    expectCreation(outcome, names, outcome.stored, 1);
    if (outcome.error) expect(outcome.error.name).toBe('BambooHRRecordError');
  });

  it('keeps the service reason for a refusal', async () => {
    const { error } = await create(['n1', 'bad2']);
    expect(error!.message).toContain('invalid name');
  });

  it('does not trust an ID in a server error', async () => {
    const { error } = await create(['n1', 'n2'], {
      headers: { location: '/employees/1' },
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
  it.each(['', '/employees/123oops', '/error?next=/employees/123'])(
    'does not infer an ID from Location %s',
    async (location) => {
      const { error, writes } = await create(['n1', 'n2'], {
        headers: { location },
        reply: () => ({ status: 201, body: {} }),
      });
      expect(writes).toHaveLength(1);
      expect(error).toMatchObject({ created: [], not_created: [2] });
      expect(error!.message).toContain('may have been created');
    }
  );
  it.each(['text/plain', 'application/json'])(
    'uses the Location of an empty successful answer with Content-Type %s',
    async (contentType) => {
      const { result, error } = await create(['n1'], {
        headers: { location: '/employees/1', 'Content-Type': contentType },
        reply: () => ({ status: 201, body: undefined }),
      });
      expect(error).toBeUndefined();
      expect(result.id).toEqual(['1']);
    }
  );

  it('still treats a non-empty unreadable application/json 201 body as unconfirmed', async () => {
    const { error, writes } = await create(['n1', 'n2'], {
      headers: { location: '/employees/1', 'Content-Type': 'application/json' },
      write: (n) => (n === 1 ? 'garble' : 200),
    });
    expect(writes).toHaveLength(1);
    expect(error).toMatchObject({ created: [], not_created: [2] });
    expect(error!.message).toContain('may have been created');
  });

  it('keeps earlier employee IDs when preparing a later record fails', async () => {
    const stored = new StoredRecords();
    const headers: Record<string, string> = {};
    const { error, writes } = await service.run(
      {
        headers,
        answer: (_method, url) => {
          if (url.includes('meta/fields'))
            return [{ id: 1, alias: 'firstName', name: 'First name' }];
          const id = url.split('?')[0].split('/').pop()!;
          return { id, firstName: stored.names.get(id) };
        },
        reply: (_method, _url, body) => {
          const name = JSON.parse(body).firstName;
          const id = stored.add(name);
          headers.location = '/employees/' + id;
          return { status: 201, body: {} };
        },
      },
      () =>
        createBambooHRRecords(
          context,
          { firstName: ['n1', BigInt(2) as unknown as string, 'n3'] },
          options
        )
    );
    expect(writes).toHaveLength(1);
    expect(error!.name).toBe('BambooHRRecordError');
    expect(error).toMatchObject({
      created: [{ record: 1, id: '1' }],
      not_created: [2, 3],
    });
  });

  it('keeps the employee ID when reading it back fails', async () => {
    const { error, writes } = await create(['n1', 'n2'], {
      answer: (_method, url) => (url.includes('meta/fields') ? [] : null),
    });
    expect(writes).toHaveLength(1);
    expect(error).toMatchObject({ created: [{ record: 1, id: '1' }], not_created: [2] });
    expect(error!.message).toContain('afterwards');
  });
});
