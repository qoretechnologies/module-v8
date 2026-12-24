// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * The names of an app's tables are loaded once for each connection and stored. A failed load must not count as the
 * load, and a table created later must be found.
 */

import { asanaClient } from '../apps/asana/client';
import {
  getAsanaCustomFields,
  getAsanaProjectByPath,
} from '../apps/asana/helpers/record-based/constants';
import { clickUpClient } from '../apps/clickup/client';
import { getClickUpListIdByPath } from '../apps/clickup/helpers/record-based/constants';
import { nocodbClient } from '../apps/nocodb/client';
import { getNocoDBTableIdByPath } from '../apps/nocodb/helpers/record-based/get-table-list';
import { trelloClient } from '../apps/trello/client';
import {
  getCustomFieldsForBoard,
  getIdsFromTablePath,
} from '../apps/trello/helpers/record-based/constants';
import { CONNECTION_STORE_RELOAD_AFTER, ConnectionStore } from '../global/helpers/connection-store';

const failure = new Error('fixture upstream failure');
const url = 'https://example.invalid';

/** What a connection sees in the service: groups (workspaces, boards) with their tables, all by name -> ID */
type TService = Record<string, { id: string; tables: Record<string, string> }>;

interface IApp {
  name: string;
  client: { get: (...args: any[]) => Promise<any> };
  /** The answer to a request */
  answer: (service: TService, path: string) => any;
  /** Resolves a table; returns the IDs of its group and of itself */
  resolve: (token: string, group: string, table: string) => Promise<string[]>;
  /** The requests of one load, for a service with one group and one table */
  requests: string[];
  /** The errors for a group and for a table that does not exist */
  errors: [string, string];
}

const groups = (service: TService, key: string) =>
  Object.entries(service).map(([name, { id }]) => ({ id, [key]: name }));
const tablesOf = (service: TService, id: string, key: string) =>
  Object.values(service)
    .filter((group) => group.id === id)
    .flatMap((group) => Object.entries(group.tables))
    .map(([name, tableId]) => ({ id: tableId, [key]: name }));
const withGid = (items: any[]) => items.map(({ id, ...rest }) => ({ gid: id, ...rest }));

const apps: IApp[] = [
  {
    name: 'Asana',
    client: asanaClient,
    answer: (service, path) => ({
      data: withGid(
        path === 'workspaces'
          ? groups(service, 'name')
          : tablesOf(service, path.split('/')[1], 'name')
      ),
    }),
    resolve: async (token, group, table) => {
      const ids = await getAsanaProjectByPath({ token, tablePath: `${group}|${table}` });
      return [ids.workspaceGid, ids.projectGid];
    },
    requests: ['workspaces', 'workspaces/g1/projects'],
    errors: ['Workspace "None" not found.', 'Project "None" not found in workspace "Top".'],
  },
  {
    name: 'Trello',
    client: trelloClient,
    answer: (service, path) =>
      path === 'members/me/boards'
        ? groups(service, 'name')
        : tablesOf(service, path.split('/')[1], 'name'),
    resolve: async (token, group, table) => {
      const ids = await getIdsFromTablePath(`${group}|${table}`, token, 'key');
      return [ids.boardId, ids.listId];
    },
    requests: ['members/me/boards', 'boards/g1/lists'],
    errors: ['Board not found: "None"', 'List not found: "None" in board "Top"'],
  },
  {
    name: 'ClickUp',
    client: clickUpClient,
    // a workspace has one space, with the ID of the workspace, and one folder with the same tables as the space
    answer: (service, path) => {
      const [kind, id, items] = path.split('/');
      if (path === 'team') {
        return { teams: groups(service, 'name') };
      }
      if (items === 'space') {
        return { spaces: [{ id, name: 'Space' }] };
      }
      if (items === 'folder') {
        return { folders: [{ id, name: 'Folder' }] };
      }
      return {
        lists: tablesOf(service, id, 'name').map((list) =>
          kind === 'folder' ? { ...list, id: `${list.id}-folder` } : list
        ),
      };
    },
    resolve: async (token, group, table) => {
      const ids = await getClickUpListIdByPath({ token, tablePath: `${group}|Space|${table}` });
      const inFolder = await getClickUpListIdByPath({
        token,
        tablePath: `${group}|Space|Folder|${table}`,
      });
      expect(inFolder.listId).toBe(`${ids.listId}-folder`);
      return [ids.workspaceId, ids.listId];
    },
    requests: ['team', 'team/g1/space', 'space/g1/list', 'space/g1/folder', 'folder/g1/list'],
    errors: ['Workspace "None" not found.', 'List "None" not found in space "Space".'],
  },
  {
    name: 'NocoDB',
    client: nocodbClient,
    // a table of the test is a base here, which has one table: only the names of workspaces and bases are stored
    answer: (service, path) => {
      const [, kind, id] = path.split('/');
      if (path === 'meta/workspaces') {
        return { list: groups(service, 'title') };
      }
      return {
        list:
          kind === 'bases' ? [{ id: `${id}-t`, title: 'Table' }] : tablesOf(service, id, 'title'),
      };
    },
    resolve: async (token, group, table) => {
      const ids = await getNocoDBTableIdByPath({
        token,
        url,
        tablePath: `${group}|${table}|Table`,
      });
      const [workspace] = ids.baseId.split('-');
      expect(ids.tableId).toBe(`${ids.baseId}-t`);
      return [workspace, ids.baseId];
    },
    requests: ['meta/workspaces', 'meta/workspaces/g1/bases'],
    errors: ['Workspace "None" not found.', 'Base "None" not found in workspace "Top".'],
  },
];

let tokens = 0;
/** Returns a token that no other test uses, so that nothing is stored for it */
const newToken = () => `fixture-${++tokens}`;

const newService = (): TService => ({ Top: { id: 'g1', tables: { First: 'g1-first' } } });

let now: number;
/** Lets the time pass after which stored names are loaded again for a name that is not among them */
const passReloadTime = () => {
  now += CONNECTION_STORE_RELOAD_AFTER;
};

beforeEach(() => {
  now = Date.UTC(2026, 0, 1);
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe.each(apps)('$name: the stored tables of a connection', (app) => {
  let sent: string[];
  let services: Record<string, TService>;
  let failing: (path: string) => boolean;

  /** The requests that load the names; NocoDB asks for the table itself each time */
  const loads = () => sent.filter((path) => !/^meta\/bases\//.test(path));

  beforeEach(() => {
    sent = [];
    services = {};
    failing = () => false;
    jest.spyOn(app.client, 'get').mockImplementation(async (path: string, { token }: any) => {
      sent.push(path);
      if (failing(path)) {
        throw failure;
      }
      return app.answer(services[token], path);
    });
  });

  it('are loaded once', async () => {
    const token = newToken();
    services[token] = newService();
    await expect(app.resolve(token, 'Top', 'First')).resolves.toEqual(['g1', 'g1-first']);
    await expect(app.resolve(token, 'Top', 'First')).resolves.toEqual(['g1', 'g1-first']);
    expect(loads()).toEqual(app.requests);
  });

  it.each(app.requests.map((path, index) => ({ path, number: index + 1 })))(
    'are loaded by the next call when request $number fails ($path)',
    async ({ path }) => {
      const token = newToken();
      services[token] = newService();
      failing = (requested) => requested === path;
      await expect(app.resolve(token, 'Top', 'First')).rejects.toThrow(failure.message);
      // it stays an error of the service as long as the service fails
      await expect(app.resolve(token, 'Top', 'First')).rejects.toThrow(failure.message);
      failing = () => false;
      await expect(app.resolve(token, 'Top', 'First')).resolves.toEqual(['g1', 'g1-first']);
    }
  );

  it('are loaded again for a table that was created later', async () => {
    const token = newToken();
    services[token] = newService();
    await app.resolve(token, 'Top', 'First');
    services[token].Top.tables.Second = 'g1-second';
    passReloadTime();
    await expect(app.resolve(token, 'Top', 'Second')).resolves.toEqual(['g1', 'g1-second']);
    services[token].Other = { id: 'g2', tables: { Third: 'g2-third' } };
    passReloadTime();
    await expect(app.resolve(token, 'Other', 'Third')).resolves.toEqual(['g2', 'g2-third']);
    // all are stored now
    sent = [];
    await app.resolve(token, 'Top', 'First');
    await app.resolve(token, 'Top', 'Second');
    expect(loads()).toEqual([]);
  });

  it('are loaded once more for a name that does not exist, and stay stored', async () => {
    const token = newToken();
    services[token] = newService();
    await app.resolve(token, 'Top', 'First');
    for (const [group, table, error] of [
      ['None', 'First', app.errors[0]],
      ['Top', 'None', app.errors[1]],
    ]) {
      sent = [];
      passReloadTime();
      await expect(app.resolve(token, group, table)).rejects.toThrow(error);
      expect(loads()).toEqual(app.requests);
    }
    sent = [];
    await app.resolve(token, 'Top', 'First');
    expect(loads()).toEqual([]);
  });

  it('are not loaded again within a minute for a name that does not exist', async () => {
    const token = newToken();
    services[token] = newService();
    await app.resolve(token, 'Top', 'First');
    services[token].Top.tables.Second = 'g1-second';
    sent = [];
    now += CONNECTION_STORE_RELOAD_AFTER - 1;
    for (let i = 0; i < 3; ++i) {
      await expect(app.resolve(token, 'None', 'First')).rejects.toThrow(app.errors[0]);
      await expect(app.resolve(token, 'Top', 'None')).rejects.toThrow(app.errors[1]);
    }
    // nor for a table that was created in that minute
    await expect(app.resolve(token, 'Top', 'Second')).rejects.toThrow('not found');
    expect(loads()).toEqual([]);
    now += 1;
    await expect(app.resolve(token, 'Top', 'Second')).resolves.toEqual(['g1', 'g1-second']);
    expect(loads()).toEqual(app.requests);
  });

  it('are loaded only once by a first call with a name that does not exist', async () => {
    const token = newToken();
    services[token] = newService();
    await expect(app.resolve(token, 'None', 'First')).rejects.toThrow(app.errors[0]);
    expect(loads()).toEqual(app.requests);
  });

  it('stay stored when loading them again fails', async () => {
    const token = newToken();
    services[token] = newService();
    await app.resolve(token, 'Top', 'First');
    failing = (path) => path === app.requests[0];
    passReloadTime();
    await expect(app.resolve(token, 'Top', 'Second')).rejects.toThrow(failure.message);
    await expect(app.resolve(token, 'Top', 'First')).resolves.toEqual(['g1', 'g1-first']);
  });

  it('are those of the connection that asks, one after the other and at the same time', async () => {
    const [one, two] = [newToken(), newToken()];
    services[one] = { Top: { id: 'one', tables: { First: 'one-first' } } };
    services[two] = { Top: { id: 'two', tables: { First: 'two-first' } } };
    for (const [token, id] of [
      [one, 'one'],
      [two, 'two'],
      [one, 'one'],
    ]) {
      await expect(app.resolve(token, 'Top', 'First')).resolves.toEqual([id, `${id}-first`]);
    }
    const mixed = [one, two, one, two].map((token) => app.resolve(token, 'Top', 'First'));
    await expect(Promise.all(mixed)).resolves.toEqual(
      ['one', 'two', 'one', 'two'].map((id) => [id, `${id}-first`])
    );
    // each connection finds its own tables
    services[one].Top.tables.Own = 'one-own';
    passReloadTime();
    await app.resolve(one, 'Top', 'Own');
    await expect(app.resolve(two, 'Top', 'Own')).rejects.toThrow('not found');
  });
});

describe('custom fields that are stored with the tables', () => {
  const customFieldApps = [
    {
      name: 'Asana',
      client: asanaClient,
      path: 'workspaces/g1/custom_fields',
      answer: (field: string) => ({ data: field ? [{ gid: field, name: field }] : [] }),
      loadFields: (token: string) => getAsanaCustomFields({ token, workspaceGid: 'g1' }),
      loadTables: (token: string) => getAsanaProjectByPath({ token, tablePath: 'None|None' }),
    },
    {
      name: 'Trello',
      client: trelloClient,
      path: 'boards/g1/customFields',
      answer: (field: string) => (field ? [{ id: field, name: field }] : []),
      loadFields: (token: string) => getCustomFieldsForBoard({ token, key: 'key', boardId: 'g1' }),
      loadTables: (token: string) => getIdsFromTablePath('None|None', token, 'key'),
    },
  ];

  it.each(customFieldApps)(
    '$name: a late answer is stored for the connection that asked',
    async ({ client, path: fieldsPath, answer, loadFields, loadTables }) => {
      const [one, two] = [newToken(), newToken()];
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      // a field of the service has the token that asked for it as its name
      jest.spyOn(client, 'get').mockImplementation(async (path: string, { token }: any) => {
        if (path === fieldsPath && token === one) {
          await held;
        }
        return answer(path === fieldsPath ? token : '') as any;
      });

      // the second connection loads its tables while the first one waits for its fields
      const first = loadFields(one);
      await expect(loadTables(two)).rejects.toThrow('not found');
      release();
      expect([...(await first).keys()]).toEqual([one]);
      expect([...(await loadFields(two)).keys()]).toEqual([two]);
    }
  );
});

it('Trello: the names are those of open boards and lists, and fields are kept for each board', async () => {
  const [token, key] = [newToken(), 'key'];
  const get = jest.spyOn(trelloClient, 'get').mockImplementation(async (path: string) => {
    const [, board] = path.split('/');
    return (
      path === 'members/me/boards'
        ? [{ id: 'g1', name: 'Top' }]
        : [{ id: `${board}-id`, name: `${board}-name` }]
    ) as any;
  });
  await getIdsFromTablePath('Top|g1-name', token, key);
  expect(get.mock.calls.map(([path, { params }]: any) => [path, params])).toEqual([
    ['members/me/boards', { filter: 'open' }],
    ['boards/g1/lists', { filter: 'open' }],
  ]);
  for (const boardId of ['g1', 'g2', 'g1']) {
    const fields = await getCustomFieldsForBoard({ token, key, boardId });
    expect([...fields.keys()]).toEqual([`${boardId}-name`]);
  }
});

it('NocoDB: one token for two servers gives the tables of each', async () => {
  const token = newToken();
  jest.spyOn(nocodbClient, 'get').mockImplementation(async (path: string, options: any) => {
    const server = new URL(options.connectionOptions.url).hostname.split('.')[0];
    return (
      path === 'meta/workspaces'
        ? { list: [{ id: 'w', title: 'Top' }] }
        : {
            list: [
              { id: `${server}-id`, title: path.startsWith('meta/bases/') ? 'Table' : 'Base' },
            ],
          }
    ) as any;
  });
  for (const server of ['one', 'two', 'one']) {
    await expect(
      getNocoDBTableIdByPath({
        token,
        url: `https://${server}.example.invalid`,
        tablePath: 'Top|Base|Table',
      })
    ).resolves.toEqual({ baseId: `${server}-id`, tableId: `${server}-id` });
  }
});

describe('ConnectionStore', () => {
  it('loads again after clear()', async () => {
    const store = new ConnectionStore<number>();
    const load = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    await expect(store.get('key', load)).resolves.toBe(1);
    await expect(store.get('key', load)).resolves.toBe(1);
    store.clear();
    await expect(store.get('key', load)).resolves.toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('looks a missing value up in a new load when the clock was set back', async () => {
    const store = new ConnectionStore<string[]>();
    const load = jest.fn().mockResolvedValueOnce(['a']).mockResolvedValueOnce(['a', 'b']);
    const find = (name: string) => (names: string[]) => {
      if (!names.includes(name)) {
        throw new Error(`${name} not found`);
      }
      return name;
    };
    await expect(store.find('key', load, find('a'))).resolves.toBe('a');
    now -= 24 * 60 * 60 * 1000;
    await expect(store.find('key', load, find('b'))).resolves.toBe('b');
    // the minute begins with each load
    await expect(store.find('key', load, find('c'))).rejects.toThrow('c not found');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('stores nothing when a load fails', async () => {
    const store = new ConnectionStore<number>();
    const load = jest.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(2);
    await expect(store.get('key', load)).rejects.toThrow(failure.message);
    await expect(store.find('key', load, (value) => value)).resolves.toBe(2);
  });
});
