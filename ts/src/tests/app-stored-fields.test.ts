// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Audiences of Mailchimp and fields of Mailchimp, Freshdesk and NetSuite are stored for each connection. What is
 * created in the service later must be found without a restart, and a connection must see its own fields only.
 */

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { freshdeskClient } from '../apps/freshdesk/client';
import { FRESHDESK_ENTITIES } from '../apps/freshdesk/helpers/record-based/constants';
import { getFreshdeskRecordType } from '../apps/freshdesk/helpers/record-based/get-record-type';
import { getMailchimpRecordType } from '../apps/mailchimp/helpers/record-based/get-record-type';
import { getMailchimpTableList } from '../apps/mailchimp/helpers/record-based/get-table-list';
import { getRecordFieldsViaQuery } from '../apps/netsuite/helpers/record-based/constants';
import { CONNECTION_STORE_RELOAD_AFTER } from '../global/helpers/connection-store';
import { EXPIRING_STORE_LIFETIME, ExpiringStore } from '../global/helpers/expiring-store';

const failure = new Error('fixture upstream failure');

let tokens = 0;
/** Returns a token that no other test uses, so that nothing is stored for it */
const newToken = () => `fixture-${++tokens}`;

let now: number;

beforeEach(() => {
  now = Date.UTC(2026, 0, 1);
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Mailchimp', () => {
  type TAudience = { id: string; fields: string[] };
  /** The audiences of each account by name, by data center and token */
  let accounts: Record<string, Record<string, TAudience>>;
  let sent: string[];
  let failing: boolean;

  const contextFor = (token: string, datacenter = 'us1') =>
    ({ conn_opts: { token, datacenter } }) as any;
  const getTables = (token: string, datacenter?: string) =>
    getMailchimpTableList(contextFor(token, datacenter));
  /** Returns the custom fields of an audience's record type */
  const getFields = async (token: string, audience: string, datacenter?: string) => {
    const type = (await getMailchimpRecordType(contextFor(token, datacenter), audience)) as any;
    return Object.keys(type.fields).filter((name) => name.startsWith('cf_'));
  };

  beforeEach(() => {
    accounts = {};
    sent = [];
    failing = false;
    jest.spyOn(QorusRequest, 'get').mockImplementation((async (request: any, endpoint: any) => {
      const path = request.path.replace(/^.*?(?=lists)/, '');
      sent.push(path);
      if (failing) {
        throw failure;
      }
      const [datacenter] = /us\d/.exec(`${endpoint.url}${request.path}`)!;
      const token = /fixture-\d+/.exec(JSON.stringify(request))![0];
      const account = accounts[`${datacenter} ${token}`];
      const [, id] = path.split('/');
      const data = id
        ? {
            merge_fields: Object.values(account)
              .find((audience) => audience.id === id)!
              .fields.map((tag) => ({ tag, name: tag, type: 'text' })),
          }
        : { lists: Object.entries(account).map(([name, audience]) => ({ name, id: audience.id })) };
      return { data: { ...data, total_items: 1 } };
    }) as any);
  });

  it('finds an audience that was created or renamed after the first load', async () => {
    const token = newToken();
    const account: Record<string, TAudience> = { One: { id: 'l1', fields: ['A'] } };
    accounts[`us1 ${token}`] = account;
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);

    account.Two = { id: 'l2', fields: ['B'] };
    account.Renamed = account.One;
    delete account.One;
    now += CONNECTION_STORE_RELOAD_AFTER;
    await expect(getFields(token, 'Two')).resolves.toEqual(['cf_B']);
    await expect(getFields(token, 'Renamed')).resolves.toEqual(['cf_A']);
    expect(sent).toEqual(['lists', 'lists/l1/merge-fields', 'lists', 'lists/l2/merge-fields']);
  });

  it('sends one request in a minute for a wrong name', async () => {
    const token = newToken();
    accounts[`us1 ${token}`] = { One: { id: 'l1', fields: [] } };
    for (const requests of [1, 1, 1]) {
      await expect(getFields(token, 'None')).rejects.toThrow('Audience "None" not found.');
      expect(sent).toHaveLength(requests);
      now += CONNECTION_STORE_RELOAD_AFTER / 3 - 1;
    }
    now += 3;
    await expect(getFields(token, 'None')).rejects.toThrow('Audience "None" not found.');
    expect(sent).toEqual(['lists', 'lists']);
  });

  it('lists the audiences that exist now, and finds each of them at once', async () => {
    const token = newToken();
    const account: Record<string, TAudience> = { One: { id: 'l1', fields: [] } };
    accounts[`us1 ${token}`] = account;
    await expect(getTables(token)).resolves.toEqual(['One']);
    account.Two = { id: 'l2', fields: ['B'] };
    await expect(getTables(token)).resolves.toEqual(['One', 'Two']);
    await expect(getFields(token, 'Two')).resolves.toEqual(['cf_B']);
    expect(sent).toEqual(['lists', 'lists', 'lists/l2/merge-fields']);
  });

  it('keeps the audiences and fields that it has when a request fails', async () => {
    const token = newToken();
    accounts[`us1 ${token}`] = { One: { id: 'l1', fields: ['A'] } };
    failing = true;
    await expect(getFields(token, 'One')).rejects.toThrow(failure.message);
    failing = false;
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);
    failing = true;
    await expect(getTables(token)).rejects.toThrow(failure.message);
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);
    now += EXPIRING_STORE_LIFETIME;
    await expect(getFields(token, 'One')).rejects.toThrow(failure.message);
    failing = false;
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);
  });

  it('shows a field that was added after 5 minutes', async () => {
    const token = newToken();
    const audience: TAudience = { id: 'l1', fields: ['A'] };
    accounts[`us1 ${token}`] = { One: audience };
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);
    audience.fields.push('B');
    now += EXPIRING_STORE_LIFETIME - 1;
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);
    expect(sent).toHaveLength(2);
    now += 1;
    await expect(getFields(token, 'One')).resolves.toEqual(['cf_A', 'cf_B']);
    expect(sent).toHaveLength(3);
  });

  it('shows each connection its own audiences and fields', async () => {
    const [token, other] = [newToken(), newToken()];
    accounts[`us1 ${token}`] = { One: { id: 'l1', fields: ['A'] } };
    accounts[`us2 ${token}`] = { One: { id: 'l1', fields: ['B'] } };
    accounts[`us1 ${other}`] = { One: { id: 'l1', fields: ['C'] } };
    for (let round = 0; round < 2; ++round) {
      await expect(getFields(token, 'One')).resolves.toEqual(['cf_A']);
      await expect(getFields(token, 'One', 'us2')).resolves.toEqual(['cf_B']);
      await expect(getFields(other, 'One')).resolves.toEqual(['cf_C']);
    }
  });
});

describe.each(FRESHDESK_ENTITIES)('Freshdesk: the custom fields of %s', (entity) => {
  let fields: Record<string, string[]>;
  let get: jest.SpyInstance;

  const getFields = async (token: string, subdomain = 'one') => {
    const type = (await getFreshdeskRecordType(
      { conn_opts: { token, subdomain } } as any,
      entity
    )) as any;
    return Object.keys(type.fields).filter((name) => name.startsWith('cf_'));
  };

  beforeEach(() => {
    fields = {};
    get = jest.spyOn(freshdeskClient, 'get').mockImplementation((async (
      _path: string,
      { token, connectionOptions }: any
    ) =>
      fields[`${connectionOptions.subdomain} ${token}`].map((name) => ({
        name,
        type: 'custom_text',
      }))) as any);
  });

  it('show a field that was added after 5 minutes', async () => {
    const token = newToken();
    fields[`one ${token}`] = ['cf_a'];
    await expect(getFields(token)).resolves.toEqual(['cf_a']);
    fields[`one ${token}`] = ['cf_a', 'cf_b'];
    now += EXPIRING_STORE_LIFETIME - 1;
    await expect(getFields(token)).resolves.toEqual(['cf_a']);
    expect(get).toHaveBeenCalledTimes(1);
    now += 1;
    await expect(getFields(token)).resolves.toEqual(['cf_a', 'cf_b']);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('belong to a connection', async () => {
    const [token, other] = [newToken(), newToken()];
    fields[`one ${token}`] = ['cf_a'];
    fields[`two ${token}`] = ['cf_b'];
    fields[`one ${other}`] = [];
    for (let round = 0; round < 2; ++round) {
      await expect(getFields(token)).resolves.toEqual(['cf_a']);
      await expect(getFields(token, 'two')).resolves.toEqual(['cf_b']);
      await expect(getFields(other)).resolves.toEqual([]);
    }
    expect(get).toHaveBeenCalledTimes(3);
  });
});

it('Freshdesk: each entity of a connection has its own custom fields', async () => {
  jest
    .spyOn(freshdeskClient, 'get')
    .mockImplementation((async (path: string) => [
      { name: `cf_${path}`, type: 'custom_text' },
    ]) as any);
  const context = { conn_opts: { token: newToken(), subdomain: 'fixture' } } as any;
  const names: string[] = [];

  for (const entity of FRESHDESK_ENTITIES) {
    const { fields } = (await getFreshdeskRecordType(context, entity)) as any;
    names.push(...Object.keys(fields).filter((name) => name.startsWith('cf_')));
  }

  expect(new Set(names).size).toBe(FRESHDESK_ENTITIES.length);
});

describe('NetSuite: the fields of a record type', () => {
  /** The first record that a connection sees, by token */
  let records: Record<string, Record<string, unknown> | undefined>;
  let post: jest.SpyInstance;
  /** Lets the answers of the requests of a token wait */
  let held: Record<string, Promise<void>>;

  const getFields = async (token: string, { accountId = 'account', recordType = 'invoice' } = {}) =>
    Object.fromEntries(await getRecordFieldsViaQuery({ token, accountId, recordType }));

  beforeEach(() => {
    records = {};
    held = {};
    post = jest.spyOn(QorusRequest, 'post').mockImplementation((async ({ headers }: any) => {
      const token = headers.Authorization.replace('Bearer ', '');
      const record = records[token];
      await held[token];
      return { data: { items: record ? [record] : [], count: record ? 1 : 0, hasMore: false } };
    }) as any);
  });

  it('appear with the first record', async () => {
    const token = newToken();
    await expect(getFields(token)).resolves.toEqual({ id: 'string' });
    records[token] = { id: '1', total: 5 };
    await expect(getFields(token)).resolves.toEqual({ id: 'string', total: 'number' });
    await expect(getFields(token)).resolves.toEqual({ id: 'string', total: 'number' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('show a field that was added after 5 minutes', async () => {
    const token = newToken();
    records[token] = { id: '1' };
    await expect(getFields(token)).resolves.toEqual({ id: 'string' });
    records[token] = { id: '1', total: 5 };
    now += EXPIRING_STORE_LIFETIME - 1;
    await expect(getFields(token)).resolves.toEqual({ id: 'string' });
    now += 1;
    await expect(getFields(token)).resolves.toEqual({ id: 'string', total: 'number' });
  });

  it.each(['first', 'second'])(
    'belong to a connection when the calls of two overlap and the %s one is answered later',
    async (later) => {
      const [first, second] = [newToken(), newToken()];
      records[first] = { id: '1', total: 5 };
      records[second] = { id: '1', name: 'x' };
      let release = () => {};
      held[later === 'first' ? first : second] = new Promise((resolve) => {
        release = resolve;
      });
      const calls = [getFields(first), getFields(second)];
      await calls[later === 'first' ? 1 : 0];
      release();
      const expected = [
        { id: 'string', total: 'number' },
        { id: 'string', name: 'string' },
      ];
      await expect(Promise.all(calls)).resolves.toEqual(expected);
      await expect(Promise.all([getFields(first), getFields(second)])).resolves.toEqual(expected);
      expect(post).toHaveBeenCalledTimes(2);
    }
  );

  it('belong to an account and a record type', async () => {
    const token = newToken();
    records[token] = { id: '1' };
    await getFields(token);
    records[token] = { name: 'x' };
    await expect(getFields(token, { accountId: 'other' })).resolves.toEqual({ name: 'string' });
    await expect(getFields(token, { recordType: 'customer' })).resolves.toEqual({ name: 'string' });
    await expect(getFields(token)).resolves.toEqual({ id: 'string' });
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('are loaded by the next call after a request that failed', async () => {
    const token = newToken();
    records[token] = { id: '1', total: 5 };
    post.mockRejectedValueOnce(failure);
    await expect(getFields(token)).rejects.toThrow(failure.message);
    await expect(getFields(token)).resolves.toEqual({ id: 'string', total: 'number' });
  });
});

describe('ExpiringStore', () => {
  it('loads again after clear()', async () => {
    const store = new ExpiringStore<number>();
    const load = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    await expect(store.get(['key'], load)).resolves.toBe(1);
    await expect(store.get(['key'], load)).resolves.toBe(1);
    store.clear();
    await expect(store.get(['key'], load)).resolves.toBe(2);
  });

  it('loads again when the clock was set back', async () => {
    const store = new ExpiringStore<number>();
    const load = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    await expect(store.get(['key'], load)).resolves.toBe(1);
    now -= 1;
    await expect(store.get(['key'], load)).resolves.toBe(2);
  });

  it('does not mix up keys whose parts have the same text together', async () => {
    const store = new ExpiringStore<string>();
    await store.get(['a', 'bc'], async () => 'first');
    await expect(store.get(['ab', 'c'], async () => 'second')).resolves.toBe('second');
    await expect(store.get(['a', 'bc', undefined], async () => 'third')).resolves.toBe('third');
  });

  it('removes values that have expired when it loads another one', async () => {
    const store = new ExpiringStore<number>();
    const size = () => (store as any).entries.size;
    await store.get(['old token'], async () => 1);
    await store.get(['another'], async () => 2);
    expect(size()).toBe(2);
    now += EXPIRING_STORE_LIFETIME;
    await store.get(['new token'], async () => 3);
    expect(size()).toBe(1);
  });
});
