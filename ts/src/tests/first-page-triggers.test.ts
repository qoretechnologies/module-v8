// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** Polling triggers with more items than fit on one page. The apps run as they are; a stand-in answers their requests. */

import { IQoreAppActionWithEventOrWebhook } from '@qoretechnologies/ts-toolkit';
import bamboohr from '../apps/bamboohr';
import googleTasks from '../apps/google-tasks';
import shopify from '../apps/shopify';
import { ITriggerCheckpoint, runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';
import { listItemsForTrigger } from '../global/helpers/list-for-trigger';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

type TItem = Record<string, unknown>;

interface IService {
  app: (locale: 'en') => { actions: { action: string }[] };
  trigger: string;
  options?: TItem;
  /** makes the item with this number; a higher number is created later */
  item: (n: number) => TItem;
  /** the ID in the event of the item with this number */
  id: (n: number) => string;
  /** what the service answers when it has these items, the oldest one first */
  answer: (items: TItem[], url: URL, body?: string) => unknown;
}

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString();

/** Shopify lists the oldest items first unless it is asked for another order. */
const answerShopify = (items: TItem[], _url: URL, body?: string) => {
  const { query } = JSON.parse(String(body)) as { query: string };
  const [, name, args] = /\{\s*(\w+)\s*\(([^)]*)\)/.exec(query) as RegExpExecArray;
  const count = Number(/first: (\d+)/.exec(args)?.[1]);
  const newestFirst = /sortKey: (CREATED_AT|ID)\b/.test(args) && /reverse: true/.test(args);
  const nodes = (newestFirst ? [...items].reverse() : items).slice(0, count);
  return { data: { [name]: { nodes } } };
};

const PAGE = 100;

const services: [string, IService][] = [
  [
    'Shopify "Shopify blog created"',
    {
      app: shopify as never,
      trigger: 'shopify-blog-trigger',
      item: (n) => ({ id: `gid://shopify/Blog/${n}`, title: `Blog ${n}`, createdAt: day(n) }),
      id: String,
      answer: answerShopify,
    },
  ],
  [
    'Shopify "Shopify new blog article"',
    {
      app: shopify as never,
      trigger: 'shopify-blog-entry-trigger',
      options: { blog_title: 'News' },
      item: (n) => ({ id: `gid://shopify/Article/${n}`, title: `Article ${n}`, createdAt: day(n) }),
      id: String,
      answer: answerShopify,
    },
  ],
  [
    'BambooHR "New time off"',
    {
      app: bamboohr as never,
      trigger: 'new_time_off',
      item: (n) => ({
        id: n,
        type: 'timeOff',
        employeeId: n,
        name: 'Name',
        start: '2026-02-01',
        end: '2026-02-02',
      }),
      id: (n) => `timeoff_${n}_2026-02-01_2026-02-02`,
      answer: (items) => items,
    },
  ],
  [
    'BambooHR "New time off request"',
    {
      app: bamboohr as never,
      trigger: 'new_time_off_request',
      item: (n) => ({
        id: String(n),
        employeeId: '1',
        name: 'Name',
        start: '2026-02-01',
        end: '2026-02-02',
        status: { status: 'requested' },
      }),
      id: String,
      answer: (items) => items,
    },
  ],
  [
    'Google Tasks "New task"',
    {
      app: googleTasks as never,
      trigger: 'new_task',
      options: { taskList: 'l-1' },
      item: (n) => ({ id: `t-${n}`, title: `Task ${n}`, updated: day(n) }),
      id: (n) => `t-${n}`,
      answer: (items, url) => {
        const count = Math.min(Number(url.searchParams.get('maxResults')), PAGE);
        const start = Number(url.searchParams.get('pageToken') ?? 0);
        const next = start + count;
        return {
          items: items.slice(start, next),
          ...(next < items.length && { nextPageToken: String(next) }),
        };
      },
    },
  ],
];

/** The numbers from 1 to `count`. */
const up = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

const fetchBefore = global.fetch;
let answer: (url: URL, body?: string) => unknown;
let requests: URL[];

beforeEach(() => {
  requests = [];
  const fetch = async (address: string | URL, init?: RequestInit) => {
    const url = new URL(address);
    requests.push(url);
    return Response.json(answer(url, init?.body as string | undefined));
  };
  Object.assign(global, { fetch });
});

afterEach(() => {
  global.fetch = fetchBefore;
  delete (global as { window?: unknown }).window;
});

/** Runs a trigger that sees one list after the other, and returns the IDs that it reported. */
const run = async (
  service: IService,
  lists: number[][],
  position?: TItem
): Promise<{ reported: unknown[]; position: TItem }> => {
  const trigger = service
    .app('en')
    .actions.find(
      ({ action }) => action === service.trigger
    ) as unknown as IQoreAppActionWithEventOrWebhook & {
    event_function: (context: unknown, update: unknown, should_stop: unknown) => Promise<void>;
  };
  const reported: unknown[] = [];
  let state = position;
  let polls = 0;
  let stopped = false;

  if (service.trigger === 'new_task') {
    // the library of Google Tasks takes the function of a browser window; without one, it imports its own
    Object.assign(global, { window: { fetch: global.fetch } });
  }

  // a trigger whose requests fail would go on for ever
  const guard = setTimeout(() => {
    stopped = true;
  }, 3000);

  const checkpoint: ITriggerCheckpoint = {
    get: () => position,
    set: (value) => {
      state = value;
    },
  };

  answer = (url, body) => {
    if (!url.searchParams.has('pageToken')) {
      polls++;
    }
    return service.answer(lists[Math.min(polls, lists.length) - 1].map(service.item), url, body);
  };

  await runWithTriggerCheckpoint(checkpoint, () =>
    trigger.event_function(
      {
        conn_opts: { token: 'fixture', shop: 'fixture', company_domain: 'fixture' },
        opts: service.options ?? {},
      },
      (item: { id: unknown }) => {
        reported.push(item.id);
      },
      // asked before each delivery, too: the last list is polled in full at least once
      () => stopped || polls > lists.length + 1
    )
  );
  clearTimeout(guard);
  expect(polls).toBeGreaterThan(lists.length + 1);

  return { reported, position: state as TItem };
};

describe.each(services)('%s', (_name, service) => {
  it.each([10, 49, 50, 60, 140])('reports new items after %i others', async (count) => {
    const { reported } = await run(service, [up(count), up(count + 1), up(count + 3)]);
    expect(reported[0]).toBe(service.id(count + 1));
    // a service that lists its items in an order of its own does not tell which one is newer
    expect(reported.slice(1).sort()).toEqual(
      [count + 2, count + 3].map((n) => service.id(n)).sort()
    );
  });

  it.each([50, 51, 60, 140])('reports nothing when some of %i items are deleted', async (count) => {
    const rest = up(count).filter((n) => n !== 5 && n !== count - 5 && n !== count);
    const { reported } = await run(service, [up(count), rest, rest]);
    expect(reported).toEqual([]);
  });

  describe('with the position that the module stored before the update', () => {
    const before = (count: number) => ({
      version: 1,
      delivered: up(Math.min(count, 50)).map((n) => service.id(n)),
    });

    it('reports none of the items that it had not seen, and then the new one', async () => {
      const { reported, position } = await run(service, [up(60), up(60), up(61)], before(60));
      expect(reported).toEqual([service.id(61)]);
      const next = await run(service, [up(62)], position);
      expect(next.reported).toEqual([service.id(62)]);
    });

    it('reports an item that was created during the update, if all others were known', async () => {
      const { reported } = await run(service, [up(41)], before(40));
      expect(reported).toEqual([service.id(41)]);
    });
  });
});

describe('Google Tasks "New task" with several pages', () => {
  const service = services[services.length - 1][1];

  it('reads all pages', async () => {
    await run(service, [up(250)]);
    expect(requests.slice(0, 3).map((url) => url.searchParams.get('pageToken'))).toEqual([
      null,
      '100',
      '200',
    ]);
    expect(requests[0].searchParams.get('maxResults')).toBe('100');
  });

  it('reads up to 1,000 tasks', async () => {
    const { reported } = await run(service, [up(1200), up(1200).slice(3)]);
    expect(reported).toEqual([]);
    expect(requests.map((url) => url.searchParams.get('pageToken')).slice(0, 11)).toEqual([
      null,
      ...up(9).map((n) => String(n * 100)),
      null,
    ]);
  });
});

describe('listItemsForTrigger', () => {
  const pages = (...all: { items?: number[] | null; next?: string | null }[]) => {
    let i = 0;
    return jest.fn(async () => all[i++] as { items: number[]; next?: string });
  };

  it('joins the pages in their order', async () => {
    const getPage = pages(
      { items: [1, 2], next: 'a' },
      { items: null, next: 'b' },
      { items: [3], next: '' }
    );
    await expect(listItemsForTrigger(getPage)).resolves.toEqual([1, 2, 3]);
    expect(getPage.mock.calls).toEqual([[undefined], ['a'], ['b']]);
  });

  it('ends at its limit', async () => {
    const getPage = pages({ items: [1, 2], next: 'a' }, { items: [3, 4], next: 'b' });
    await expect(listItemsForTrigger(getPage, 3)).resolves.toEqual([1, 2, 3]);
    expect(getPage).toHaveBeenCalledTimes(2);
  });

  it('refuses a listing that goes round in circles', async () => {
    const getPage = pages(
      { items: [1], next: 'a' },
      { items: [2], next: 'b' },
      { items: [1], next: 'a' }
    );
    await expect(listItemsForTrigger(getPage)).rejects.toThrow('the same page twice');
  });

  it('returns nothing when a page fails', async () => {
    const getPage = jest
      .fn()
      .mockResolvedValueOnce({ items: [1], next: 'a' })
      .mockRejectedValueOnce(new Error('upstream unavailable'));
    await expect(listItemsForTrigger(getPage)).rejects.toThrow('upstream unavailable');
  });
});
