/**
 * Searches in ActiveCampaign over more records than one page of the service: every record is returned once
 *
 * The client is replaced by a service that behaves as the API is documented: at most 100 records in an answer, contacts
 * by e-mail address without another order, "id_greater" for contacts only, and the number of all records in the answer.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { activeCampaignClient } from '../apps/active-campaign/helpers/constants';
import { searchActiveCampaignRecords } from '../apps/active-campaign/helpers/record-based/search-records';

const context: any = { conn_opts: { token: 't', instance_url: 'https://ac.example.com' } };

type TRecord = Record<string, any>;

const cmp = (name: string, exp: string, value: unknown): any => ({
  exp,
  args: [
    { type_code: 'field reference', field: name },
    { type_code: 'value', value },
  ],
});

/** Returns records with the IDs 1 to count; their e-mail addresses have the opposite order */
const make = (count: number): TRecord[] =>
  Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    email: `${String(900000 - i)}@example.com`,
    firstName: i % 2 ? 'Bob' : 'Ann',
    title: `T${i % 2}`,
    name: `N${i % 2}`,
  }));

const range = (count: number): string[] => make(count).map(({ id }) => id);
const sorted = (ids: string[]): string[] => [...ids].sort((a, b) => Number(a) - Number(b));

describe('a search in ActiveCampaign over several pages', () => {
  let records: TRecord[];
  let requests: TRecord[];
  /** The number that the service gives: of all records of the search, of those after the last ID, or none */
  let totals: 'all' | 'rest' | 'none';
  /** Called before the answer with the given number (1 for the first) */
  let change: Record<number, () => void>;

  beforeEach(() => {
    totals = 'all';
    requests = [];
    change = {};
    jest.spyOn(activeCampaignClient, 'get').mockImplementation(async (path: string, options: any) => {
      const params = options.params;
      requests.push(params);
      change[requests.length]?.();
      // a search that does not end
      if (requests.length > 200) {
        throw new Error('too many requests');
      }
      const contacts = path === 'contacts';
      let found = [...records];
      if (contacts && !params['orders[id]']) {
        found.sort((a, b) => a.email.localeCompare(b.email));
      } else {
        found.sort((a, b) => Number(a.id) - Number(b.id));
      }
      if (contacts && params['orders[id]']?.toLowerCase() === 'desc') {
        found.reverse();
      }
      const rest = contacts && params.id_greater ? found.filter(({ id }) => Number(id) > params.id_greater) : found;
      const offset = params.offset ?? 0;
      const total = totals === 'all' ? found.length : rest.length;
      return {
        [path]: rest.slice(offset, offset + Math.min(params.limit ?? 20, 100)),
        meta: totals === 'none' ? {} : { total: String(total) },
      } as any;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  /** Reads as the module does: a block with fewer records than its size is the last one */
  const read = async (size: number, table = 'Contacts', where?: any, opts?: any): Promise<string[]> => {
    const next = await searchActiveCampaignRecords(context, where, { table, ...opts });
    const ids: string[] = [];
    while (true) {
      const block: any = await next(context, size);
      const count = block?.id?.length ?? 0;
      expect(count).toBeLessThanOrEqual(size);
      ids.push(...(block?.id ?? []));
      if (count < size) {
        return ids;
      }
    }
  };

  describe.each(['all', 'rest', 'none'] as const)('with the number of "%s" records', (kind) => {
    beforeEach(() => {
      totals = kind;
    });

    it.each(
      (['Contacts', 'Deals', 'Accounts'] as const).flatMap((table) =>
        [0, 1, 99, 100, 101, 200, 250].flatMap((count) =>
          [30, 100, 1000].map((size): [string, number, number] => [table, count, size])
        )
      )
    )('returns all records of %s: %i records, blocks of %i', async (table, count, size) => {
      records = make(count);
      expect(await read(size, table)).toEqual(range(count));
    });
  });

  it('makes no request after the last page if the service says how many records there are', async () => {
    for (const kind of ['all', 'rest'] as const) {
      totals = kind;
      records = make(100);
      requests = [];
      await read(1000);
      expect(requests.length).toBe(1);
    }
    totals = 'rest';
    records = make(200);
    requests = [];
    await read(1000);
    expect(requests.length).toBe(2);
    records = make(200);
    requests = [];
    await read(1000, 'Deals');
    expect(requests.length).toBe(2);
  });

  it.each(['Contacts', 'Deals', 'Accounts'])('has no limit of its own in %s', async (table) => {
    records = make(10250);
    expect((await read(1000, table)).length).toBe(10250);
  });

  it.each([1, 30, 100, 101, 150, 250, 300])('returns at most %i records, if this is the limit', async (limit) => {
    records = make(250);
    for (const size of [30, 100, 1000]) {
      expect(await read(size, 'Contacts', undefined, { limit })).toEqual(range(Math.min(limit, 250)));
    }
  });

  it('returns all records of a condition, and the limit counts those that match', async () => {
    records = make(250);
    const fields = { Contacts: 'firstName', Deals: 'title', Accounts: 'name' };
    for (const [table, field] of Object.entries(fields)) {
      const where = cmp(field, '==', { Contacts: 'Bob', Deals: 'T1', Accounts: 'N1' }[table]);
      const expected = range(250).filter((id) => Number(id) % 2 === 0);
      for (const size of [30, 100, 1000]) {
        expect(await read(size, table, where)).toEqual(expected);
        expect(await read(size, table, where, { limit: 110 })).toEqual(expected.slice(0, 110));
      }
    }
    // a small limit does not make small pages
    requests = [];
    expect(await read(1000, 'Contacts', cmp('id', '==', '240'), { limit: 1 })).toEqual(['240']);
    expect(requests.map(({ limit }) => limit)).toEqual([100, 100, 100]);
  });

  it('keeps an order that was asked for', async () => {
    records = make(250);
    const order = (field: string, direction: string) => ({ orderBy: { field, direction } });
    expect(await read(1000, 'Contacts', undefined, order('id', 'desc'))).toEqual(range(250).reverse());
    expect(await read(1000, 'Contacts', undefined, order('email', 'asc'))).toEqual(range(250).reverse());
    expect(await read(1000, 'Contacts', undefined, order('id', 'asc'))).toEqual(range(250));
  });

  describe('while the records change', () => {
    const remove = (...ids: string[]) => () => {
      records = records.filter(({ id }) => !ids.includes(id));
    };

    it.each(['Contacts', 'Deals', 'Accounts'])('skips none in %s after one is deleted', async (table) => {
      for (const answer of [2, 3]) {
        for (const size of [30, 1000]) {
          records = make(250);
          requests = [];
          change = { [answer]: remove('1', '2') };
          // the deleted ones were read before
          expect(sorted(await read(size, table))).toEqual(range(250));
        }
      }
    });

    it('skips no contact in another order either', async () => {
      const orderBy = { field: 'email', direction: 'asc' };
      for (const size of [30, 1000]) {
        records = make(250);
        requests = [];
        // the first two by address
        change = { 2: remove('250', '249') };
        expect(sorted(await read(size, 'Contacts', undefined, { orderBy }))).toEqual(range(250));
        expect(requests.every((params) => params.id_greater === undefined)).toBe(true);
      }
    });

    it.each(['Contacts', 'Deals'])('skips none in %s if the last page becomes empty', async (table) => {
      records = make(101);
      change = { 2: remove('1') };
      expect(sorted(await read(1000, table))).toEqual(range(101));
    });

    it('returns a contact once, and skips none, if an e-mail address changes', async () => {
      // 1 is the last one by address: it moves to the start, and the others by one place to the end
      records = make(250);
      change = {
        2: () => {
          records.find(({ id }) => id === '1')!.email = '0@example.com';
          records.find(({ id }) => id === '250')!.email = 'z@example.com';
        },
      };
      expect(await read(1000)).toEqual(range(250));
    });

    it('returns a record once if another one is created before it', async () => {
      records = make(250);
      change = { 2: () => records.push({ ...make(1)[0], id: '0' }) };
      const ids = await read(1000, 'Deals');
      expect(sorted(ids)).toEqual(range(250));
    });

    it('returns a contact that is created during the search', async () => {
      records = make(250);
      change = { 2: () => records.push(make(251)[250]) };
      expect(await read(1000)).toEqual(range(251));
    });
  });

  it('ends with an error if the service does not go on after the last ID', async () => {
    records = make(250);
    const get = jest.mocked(activeCampaignClient.get).getMockImplementation()!;
    jest.mocked(activeCampaignClient.get).mockImplementation((path, options: any) =>
      get(path, { ...options, params: { ...options.params, id_greater: undefined } })
    );
    await expect(read(1000)).rejects.toThrow(
      'The service did not return the contacts in the order of their IDs: 1 after 100'
    );
    expect(requests.length).toBe(2);
  });
});
