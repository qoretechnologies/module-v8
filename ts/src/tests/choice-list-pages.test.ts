// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { nextOffset } from '../global/helpers/choice-list';
import { StandInService } from './helpers/stand-in-service';

const service = new StandInService();
beforeAll(() => service.start());
afterAll(() => service.stop());
afterEach(() => jest.restoreAllMocks());

const context: any = {
  conn_opts: { token: 'made-up' },
  opts: { workspace: 'w', space_id: 's', environment_id: 'e' },
};

/** The entries of a page from the first one on, the position of the next page if there is one, and the number of all */
type TAnswer = (ids: number[], next: string | undefined, total: number) => object;

interface IApp {
  /** the parameters of a request: the position and the number of entries */
  position: string;
  size: string;
  /** the position of a page is the number of entries before it */
  offset?: boolean;
  answer: TAnswer;
}

interface IList {
  name: string;
  /** the function that gives the choices, as a file and its name */
  get: [string, string];
  /** the requests of the list; the others get the answer of "other" */
  path: RegExp;
  other?: (url: string) => object;
  app: IApp;
}

const youtube: IApp = {
  position: 'pageToken',
  size: 'maxResults',
  answer: (ids, next) => ({
    items: ids.map((id) => ({
      id: String(id),
      snippet: {
        title: `Title ${id}`,
        resourceId: { videoId: String(id), channelId: String(id) },
      },
    })),
    nextPageToken: next,
  }),
};
const graph: IApp = {
  position: '$skiptoken',
  size: '$top',
  answer: (ids, next) => ({
    value: ids.map((id) => ({ id: String(id), displayName: `Name ${id}` })),
    ...(next && {
      '@odata.nextLink': `https://graph.microsoft.com/v1.0/list?$top=100&$skiptoken=${next}`,
    }),
  }),
};
const clickup = (key: string): IApp => ({
  position: 'cursor',
  size: 'limit',
  answer: (ids, next) => ({
    [key]: ids.map((id) => ({ id: String(id), name: `Name ${id}` })),
    ...(next && { next_cursor: next }),
  }),
});
const brevo = (key: string): IApp => ({
  position: 'offset',
  size: 'limit',
  offset: true,
  answer: (ids, _next, total) => ({
    [key]: ids.map((id) => ({ id, name: `Name ${id}` })),
    count: total,
  }),
});
const contentful: IApp = {
  position: 'skip',
  size: 'limit',
  offset: true,
  answer: (ids, _next, total) => ({
    items: ids.map((id) => ({ sys: { id: String(id) }, name: `Name ${id}`, fields: {} })),
    total,
  }),
};
const locales = () => ({ items: [{ code: 'en-US', default: true }] });

const lists: IList[] = [
  {
    name: 'YouTube, playlists',
    get: ['youtube/helpers/get-playlist-allowed-values', 'getYouTubeUserPlaylistsAllowedValues'],
    path: /\/playlists\?/,
    app: youtube,
  },
  {
    name: 'YouTube, channels',
    get: ['youtube/helpers/get-user-channel-allowed-values', 'getYouTubeUserChannelsAllowedValues'],
    path: /\/channels\?/,
    app: youtube,
  },
  {
    name: 'YouTube, videos',
    get: ['youtube/helpers/get-user-video-allowed-values', 'getYouTubeUserVideosAllowedValues'],
    path: /\/playlistItems\?/,
    other: () => ({ items: [{ contentDetails: { relatedPlaylists: { uploads: 'u' } } }] }),
    app: youtube,
  },
  {
    name: 'YouTube, subscriptions',
    get: [
      'youtube/helpers/get-user-subscriptions-allowed-values',
      'getYouTubeUserSubscriptionsAllowedValues',
    ],
    path: /\/subscriptions\?/,
    app: youtube,
  },
  {
    name: 'Active Directory, users',
    get: [
      'active-directory/helpers/get-user-allowed-values',
      'getActiveDirectoryUserAllowedValues',
    ],
    path: /\/v1.0\/(users|list)\?/,
    app: graph,
  },
  {
    name: 'Active Directory, groups',
    get: [
      'active-directory/helpers/get-group-allowed-values',
      'getActiveDirectoryGroupAllowedValues',
    ],
    path: /\/v1.0\/(groups|list)\?/,
    app: graph,
  },
  {
    name: 'ClickUp, channels',
    get: ['clickup/helpers/get-channel-id-allowed-values', 'getClickUpChannelIdAllowedValues'],
    path: /\/api\/v3\/workspaces\/w\/chat\/channels/,
    app: clickup('data'),
  },
  {
    name: 'ClickUp, docs',
    get: ['clickup/helpers/get-document-id-allowed-values', 'getClickUpDocumentIdAllowedValues'],
    path: /\/api\/v3\/workspaces\/w\/docs/,
    app: clickup('docs'),
  },
  {
    name: 'Brevo, lists',
    get: ['brevo/helpers/get-list-allowed-values', 'getBrevoListAllowedValues'],
    path: /\/contacts\/lists/,
    app: brevo('lists'),
  },
  {
    name: 'Brevo, folders',
    get: ['brevo/helpers/get-folder-allowed-values', 'getBrevoFolderAllowedValues'],
    path: /\/contacts\/folders/,
    app: brevo('folders'),
  },
  {
    name: 'Contentful, spaces',
    get: ['contentful/helpers/get-space-allowed-values', 'getContentfulSpaceAllowedValues'],
    path: /^\/spaces/,
    // without spaces, those of the organizations are read
    other: () => ({ items: [] }),
    app: contentful,
  },
  {
    name: 'Contentful, spaces of an organization',
    get: ['contentful/helpers/get-space-allowed-values', 'getContentfulSpaceAllowedValues'],
    path: /^\/organizations\/o\/spaces/,
    other: (url) =>
      url.startsWith('/organizations')
        ? { items: [{ sys: { id: 'o' } }], total: 1 }
        : { items: [], total: 0 },
    app: contentful,
  },
  {
    // each organization has one space with its number
    name: 'Contentful, organizations',
    get: ['contentful/helpers/get-space-allowed-values', 'getContentfulSpaceAllowedValues'],
    path: /^\/organizations\?/,
    other: (url) => {
      const [, id] = /^\/organizations\/(\d+)\/spaces/.exec(url) ?? [];
      return id
        ? contentful.answer([Number(id)], undefined, 1)
        : contentful.answer([], undefined, 0);
    },
    app: contentful,
  },
  {
    name: 'Contentful, environments',
    get: [
      'contentful/helpers/get-environment-allowed-values',
      'getContentfulEnvironmentAllowedValues',
    ],
    path: /^\/spaces\/s\/environments/,
    app: contentful,
  },
  {
    name: 'Contentful, content types',
    get: [
      'contentful/helpers/get-content-type-allowed-values',
      'getContentfulContentTypeAllowedValues',
    ],
    path: /\/environments\/e\/(public\/)?content_types/,
    app: contentful,
  },
  {
    name: 'Contentful, entries',
    get: ['contentful/helpers/get-entry-allowed-values', 'getContentfulEntryAllowedValues'],
    path: /\/environments\/e\/entries/,
    other: locales,
    app: contentful,
  },
  {
    name: 'Contentful, assets',
    get: ['contentful/helpers/get-asset-allowed-values', 'getContentfulAssetAllowedValues'],
    path: /\/environments\/e\/assets/,
    other: locales,
    app: contentful,
  },
];

/** Reads the choices of a list; "page" gives the answer to a request with the given position and number of entries */
const read = async (
  { get: [file, name], path, other, app }: IList,
  page: (position: string | undefined, size: number) => object
) => {
  const get = require(`../apps/${file}`)[name];
  const positions: (string | undefined)[] = [];
  const { result, error } = await service.run(
    {
      answer: (_method, url) => {
        if (!path.test(url)) {
          return other!(url);
        }
        const query = new URL(url, 'https://www.example.com').searchParams;
        const position = query.get(app.position) ?? undefined;
        positions.push(position);
        return page(position, Number(query.get(app.size)));
      },
    },
    () => get(context)
  );
  return { values: result?.map(({ value }: any) => Number(value)), error, positions };
};

const range = (from: number, to: number) =>
  Array.from({ length: Math.max(to - from, 0) }, (_, i) => from + i);

/** A service with this number of entries */
const entries =
  ({ app }: IList, total: number) =>
  (position: string | undefined, size: number) => {
    const from = Number(position ?? 0);
    const end = Math.min(total, from + size);
    return app.answer(range(from, end), end < total ? String(end) : undefined, total);
  };

describe.each(lists)('the choices of $name', (list) => {
  it.each([
    [0, 0],
    [1, 1],
    [250, 250],
    [1000, 1000],
    [1001, 1000],
  ])('with %p entries are %p', async (total, expected) => {
    const { values, error, positions } = await read(list, entries(list, total));
    expect(error).toBeUndefined();
    expect(values).toEqual(range(0, expected));
    // every page is asked for once, and none after the last one
    expect(new Set(positions).size).toBe(positions.length);
  });

  it('have an entry once that comes again on the next page', async () => {
    const pages = [
      list.app.answer([1, 2], '2', 4),
      list.app.answer([2, 3], undefined, 4),
      list.app.answer([], undefined, 4),
    ];
    const { values, error } = await read(list, () => pages.shift()!);
    expect(error).toBeUndefined();
    expect(values).toEqual([1, 2, 3]);
  });
});

describe.each(lists.filter(({ app }) => app.offset))('the choices of $name', (list) => {
  it.each([
    ['after other entries', [1, 2]],
    ['at the start', []],
  ])(
    'end with an error at a page without entries %s if the service counts more',
    async (_name, first) => {
      const pages = [list.app.answer(first, undefined, 9), list.app.answer([], undefined, 9)];
      const { values, error, positions } = await read(list, () => pages.shift()!);
      expect(values).toBeUndefined();
      expect(String(error)).toContain(
        `The list is incomplete: the service counts 9 entries, but gives only ${first.length}`
      );
      expect(positions).toHaveLength(first.length ? 2 : 1);
    }
  );

  it('end at a page without entries if the service counts no more now', async () => {
    const pages = [list.app.answer([1, 2], undefined, 9), list.app.answer([], undefined, 2)];
    const { values, error } = await read(list, () => pages.shift()!);
    expect(error).toBeUndefined();
    expect(values).toEqual([1, 2]);
  });
});

describe.each(lists.filter(({ app }) => !app.offset))('the choices of $name', (list) => {
  it('go on after a page without entries', async () => {
    const pages = [
      list.app.answer([1], 'p', 0),
      list.app.answer([], 'q', 0),
      list.app.answer([2], undefined, 0),
    ];
    const { values, error, positions } = await read(list, () => pages.shift()!);
    expect(error).toBeUndefined();
    expect(values).toEqual([1, 2]);
    expect(positions).toEqual([undefined, 'p', 'q']);
  });

  it('end with an error at the position of an earlier page', async () => {
    const next = ['p', 'q', 'p', 'q', 'p'];
    const { error, positions } = await read(list, () => list.app.answer([], next.shift(), 0));
    expect(error?.message).toContain(`${list.name}: The list is incomplete`);
    expect(positions).toEqual([undefined, 'p', 'q']);
  });
});

describe('Active Directory', () => {
  const [, groups] = lists.filter(({ app }) => app === graph);

  it('gets the header for the order of the entries with every page', async () => {
    const fetch = jest.spyOn(global, 'fetch');
    await read(groups, entries(groups, 250));
    const levels = fetch.mock.calls.map(([input, init]) =>
      new Headers(init?.headers ?? (input as Request).headers).get('ConsistencyLevel')
    );
    expect(levels).toEqual(['eventual', 'eventual', 'eventual']);
  });

  it('gives the text of a group with its choice', async () => {
    const get = require('../apps/active-directory/helpers/get-group-allowed-values');
    const { result } = await service.run(
      { answer: () => ({ value: [{ id: 'g', displayName: 'Group', description: 'A text' }] }) },
      () => get.getActiveDirectoryGroupAllowedValues(context)
    );
    expect(result).toEqual([{ value: 'g', display_name: 'Group', desc: 'A text' }]);
  });
});

describe('Contentful', () => {
  // the documentation of the service shows the order with entries; it names none for content types
  it.each([
    ['entries', '-sys.createdAt,sys.id'],
    ['assets', '-sys.createdAt,sys.id'],
    ['content types', null],
  ])('asks for the %s in this order: %s', async (name, order) => {
    const list = lists.find((entry) => entry.name === `Contentful, ${name}`)!;
    const orders: (string | null)[] = [];
    const { error } = await service.run(
      {
        answer: (_method, url) => {
          if (!list.path.test(url)) {
            return locales();
          }
          orders.push(new URL(url, 'https://www.example.com').searchParams.get('order'));
          return contentful.answer([], undefined, 0);
        },
      },
      () => require(`../apps/${list.get[0]}`)[list.get[1]](context)
    );
    expect(error).toBeUndefined();
    expect(orders).toEqual([order]);
  });
});

describe('the position after a page', () => {
  it.each([
    [0, 50, 120, '50'],
    [50, 50, 120, '100'],
    [100, 20, 120, undefined],
    [50, 50, 100, undefined],
    [120, 0, 120, undefined],
    [0, 0, 0, undefined],
    [0, 50, undefined, '50'],
    [50, 0, undefined, undefined],
  ])('at %p with %p of %p entries is %p', (offset, count, total, expected) => {
    expect(nextOffset(offset, range(0, count), total, 'App, list')).toBe(expected);
  });

  it.each([
    [0, 1],
    [50, 120],
  ])('at %p with no entries of %p is an error', (offset, total) => {
    for (const items of [[], null, undefined]) {
      expect(() => nextOffset(offset, items, total, 'App, list')).toThrow(
        `App, list: The list is incomplete: the service counts ${total} entries, but gives only ${offset}`
      );
    }
  });
});
