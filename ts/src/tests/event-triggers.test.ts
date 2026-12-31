import { createPollReporter, withRequestStatus } from '../global/helpers/poll-report';
import { runInNewContext } from 'node:vm';
import {
  pollCreatedItemsForTrigger,
  pollUpdatedItemsForTrigger,
} from '../global/helpers/event-triggers';
import { withCheckpointSupport } from '../ActionsCatalogue';
import {
  getTriggerCheckpoint,
  getTriggerPoll,
  ITriggerCheckpoint,
  runWithTriggerCheckpoint,
  toEpochMs,
} from '../global/helpers/trigger-checkpoint';
import { PollHost } from './utils/poll-host';
import { throughHost } from './utils/through-host';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

interface ITestItem extends Record<string, any> {
  id: string;
  created: number;
  updated?: string;
}

/** A checkpoint API that also exposes what it stored, so a test can assert on it. */
type TTestCheckpoint = ITriggerCheckpoint & {
  saved: Record<string, any>[];
  state?: Record<string, any>;
};

/**
 * A checkpoint API backed by memory, standing in for the host's durable storage.
 *
 * @param initial - the state a previous run left behind, if any.
 * @param trace - optional log that records when a store happens, so a test can assert the order of
 * delivery against storage rather than only that both occurred.
 */
const makeCheckpoint = (initial?: Record<string, any>, trace?: string[]): TTestCheckpoint => {
  const cp: TTestCheckpoint = {
    state: initial,
    saved: [],
    get: () => cp.state,
    set: async (state: Record<string, any>) => {
      trace?.push('stored');
      cp.state = state;
      cp.saved.push(state);
    },
  };

  return cp;
};

describe('pollCreatedItemsForTrigger', () => {
  it('delivers items oldest-first from a newest-first page', async () => {
    const delivered: string[] = [];
    let polls = 0;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      // newest first, as a "latest N" API returns
      getItems: async () => {
        polls++;
        return [
          { id: 'c', created: 30 },
          { id: 'b', created: 20 },
          { id: 'a', created: 10 },
        ];
      },
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls > 1,
    });

    // the first getItems() establishes the baseline, so nothing is delivered without a checkpoint
    expect(delivered).toEqual([]);
  });

  it('delivers new items oldest-first once a baseline exists', async () => {
    const delivered: string[] = [];
    let polls = 0;
    let page: ITestItem[] = [{ id: 'a', created: 10 }];

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () => {
        // the baseline sees only 'a'; two newer items appear afterwards, newest first
        const result = page;
        polls++;
        page = [
          { id: 'c', created: 30 },
          { id: 'b', created: 20 },
          { id: 'a', created: 10 },
        ];
        return result;
      },
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls > 2,
    });

    expect(delivered).toEqual(['b', 'c']);
  });

  it('sorts by an explicit ordering key rather than assuming newest-first', async () => {
    const delivered: string[] = [];
    let polls = 0;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      orderKey: (item) => item.created,
      // deliberately unordered: reversing this page would not produce ascending order
      getItems: async () =>
        polls++ === 0
          ? []
          : [
              { id: 'b', created: 20 },
              { id: 'c', created: 30 },
              { id: 'a', created: 10 },
            ],
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls > 2,
    });

    expect(delivered).toEqual(['a', 'b', 'c']);
  });

  it('awaits an asynchronous update so events keep their order', async () => {
    const delivered: string[] = [];
    let polls = 0;
    const delays: Record<string, number> = { a: 30, b: 10, c: 1 };

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () =>
        polls++ === 0
          ? []
          : [
              { id: 'c', created: 30 },
              { id: 'b', created: 20 },
              { id: 'a', created: 10 },
            ],
      // the slowest item is the oldest: without awaiting, it would be delivered last
      update: async (item) => {
        await new Promise((resolve) => setTimeout(resolve, delays[item.id]));
        delivered.push(item.id);
      },
      should_stop: () => polls > 2,
    });

    expect(delivered).toEqual(['a', 'b', 'c']);
  });

  it('keeps polling after an item fails, and retries that item', async () => {
    const delivered: string[] = [];
    let polls = 0;
    let failed = false;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () =>
        polls++ === 0
          ? []
          : [
              { id: 'b', created: 20 },
              { id: 'a', created: 10 },
            ],
      update: (item) => {
        if (item.id === 'a' && !failed) {
          failed = true;
          throw new Error('transient delivery failure');
        }
        delivered.push(item.id);
      },
      should_stop: () => polls > 4,
    });

    // the failure ended its cycle without recording 'a' as delivered, and polling continued, so both
    // items are delivered in order on a later cycle
    expect(failed).toBe(true);
    expect(delivered).toEqual(['a', 'b']);
  });

  it('keeps polling after getItems() fails', async () => {
    const delivered: string[] = [];
    let polls = 0;
    let threw = false;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () => {
        const cycle = polls++;
        if (cycle === 1 && !threw) {
          threw = true;
          throw new Error('upstream unavailable');
        }
        return cycle === 0 ? [] : [{ id: 'a', created: 10 }];
      },
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls > 4,
    });

    expect(threw).toBe(true);
    expect(delivered).toEqual(['a']);
  });

  it('resumes from a durable checkpoint instead of re-baselining', async () => {
    const delivered: string[] = [];
    let polls = 0;
    const checkpoint = makeCheckpoint({ version: 1, delivered: ['a'] });

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        // 'b' arrived while the trigger was down; without the checkpoint it would be baselined away
        getItems: async () => {
          polls++;
          return [
            { id: 'b', created: 20 },
            { id: 'a', created: 10 },
          ];
        },
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > 1,
      })
    );

    expect(delivered).toEqual(['b']);
    expect(checkpoint.saved.at(-1)).toEqual({ version: 1, delivered: ['a', 'b'] });
  });

  it('stores a checkpoint only after the item has been delivered', async () => {
    // both the delivery and the store append here, so the assertion sees their real relative order:
    // storing a position first would mean a failure loses the item it covers
    const order: string[] = [];
    let polls = 0;
    const checkpoint = makeCheckpoint({ version: 1, delivered: [] }, order);

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => {
          polls++;
          return [
            { id: 'a', created: 10 },
            { id: 'b', created: 20 },
          ];
        },
        update: (item) => {
          order.push(`delivered:${item.id}`);
        },
        should_stop: () => polls > 1,
      })
    );

    // note the page is reversed, so 'b' is delivered first
    expect(order).toEqual(['delivered:b', 'stored', 'delivered:a', 'stored']);
    expect(checkpoint.saved).toHaveLength(2);
  });

  it('does not store a checkpoint for an item whose delivery failed', async () => {
    let polls = 0;
    const checkpoint = makeCheckpoint({ version: 1, delivered: [] });

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => {
          polls++;
          return [{ id: 'a', created: 10 }];
        },
        update: () => {
          throw new Error('delivery failed');
        },
        should_stop: () => polls > 1,
      })
    );

    expect(checkpoint.saved).toHaveLength(0);
    expect(checkpoint.state).toEqual({ version: 1, delivered: [] });
  });

  it('survives a checkpoint storage failure without stopping delivery', async () => {
    const delivered: string[] = [];
    let polls = 0;
    const checkpoint: ITriggerCheckpoint = {
      get: () => ({ version: 1, delivered: [] }),
      set: async () => {
        throw new Error('checkpoint storage unavailable');
      },
    };

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => {
          polls++;
          return [
            { id: 'b', created: 20 },
            { id: 'a', created: 10 },
          ];
        },
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > 1,
      })
    );

    // a checkpoint that cannot be stored costs re-delivery after a restart, never a lost item
    expect(delivered).toEqual(['a', 'b']);
  });

  it('works unchanged when the host provides no checkpoint', async () => {
    const delivered: string[] = [];
    let polls = 0;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () => (polls++ === 0 ? [] : [{ id: 'a', created: 10 }]),
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls > 2,
    });

    expect(delivered).toEqual(['a']);
  });
});

describe('items with long keys', () => {
  // the IDs of an app often differ only at their end
  const longId = (n: number) => `${'AAMkAGI2TG93AAA='.repeat(9)}${String(n).padStart(8, '0')}`;
  const page = (from: number, to: number) =>
    Array.from({ length: from - to + 1 }, (_, i) => ({ id: longId(from - i), created: from - i }));
  const poll = async (pages: ITestItem[][], checkpoint: TTestCheckpoint) => {
    const delivered: string[] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => pages[Math.min(polls++, pages.length - 1)],
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > pages.length,
      })
    );

    return delivered;
  };

  it('delivers each one once, with its whole key', async () => {
    const checkpoint = makeCheckpoint();
    await expect(poll([page(50, 1), page(52, 3)], checkpoint)).resolves.toEqual(
      [51, 52].map(longId)
    );
    // and after a restart
    await expect(poll([page(53, 4)], checkpoint)).resolves.toEqual([longId(53)]);
  });

  it('keeps the position small', async () => {
    const checkpoint = makeCheckpoint();
    const pages = Array.from({ length: 24 }, (_, i) => page((i + 1) * 50, i * 50 + 1));
    await expect(poll(pages, checkpoint)).resolves.toHaveLength(1150);
    expect(checkpoint.state!.delivered).toHaveLength(1000);
    expect(JSON.stringify(checkpoint.state).length).toBeLessThan(40_000);
  });

  it('reads a position that was stored with whole keys', async () => {
    const checkpoint = makeCheckpoint({ version: 1, delivered: page(50, 1).map(({ id }) => id) });
    await expect(poll([page(51, 2)], checkpoint)).resolves.toEqual([longId(51)]);
    expect(JSON.stringify(checkpoint.state)).not.toContain('AAMkAGI2TG93AAA=AAMk');
  });

  it('keeps the keys of 40 characters and fewer, and numbers', async () => {
    const checkpoint = makeCheckpoint();
    const items = ['a', 'b'.repeat(40), 'c'.repeat(41), '00000000-0000-4000-8000-000000000000', 7];
    await poll([items.map((id) => ({ id, created: 1 }) as ITestItem)], checkpoint);
    expect(checkpoint.state!.delivered).toEqual([
      items[0],
      items[1],
      expect.stringMatching(/^#[A-Za-z0-9+/]{24}$/),
      items[3],
      7,
    ]);
  });

  it('works in single polls, also with a position that was stored with whole keys', async () => {
    const host = new PollHost();
    const once = async (items: ITestItem[]) => {
      const { events, error } = await host.poll((update, should_stop) =>
        pollCreatedItemsForTrigger<ITestItem>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems: async () => items,
          update,
          should_stop,
        })
      );
      expect(error).toBeUndefined();
      return events.map(({ id }) => id);
    };

    await expect(once(page(3, 1))).resolves.toEqual([]);
    host.position.delivered = page(3, 1).map(({ id }) => id);
    await expect(once(page(4, 2))).resolves.toEqual([longId(4)]);
  });
});

describe('the stored edits of updated items', () => {
  type TEdited = { id: string | number | undefined; updated: string };
  const edited = (id: TEdited['id'], time: number): TEdited => ({
    id,
    updated: Number.isFinite(time) ? new Date(time).toISOString() : 'no time',
  });
  const BASE = Date.parse('2026-12-28T12:00:00.000Z');

  const poll = async (
    pages: TEdited[][],
    checkpoint: TTestCheckpoint,
    options: { retainWindowMs?: number; cursors?: any[] } = {}
  ) => {
    const { cursors = [], retainWindowMs } = options;
    const delivered: TEdited['id'][] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<TEdited>({
        trigger_name: 'test',
        uniqueField: 'id',
        updatedDateField: 'updated',
        retainWindowMs,
        getItems: async (cursor) => {
          cursors.push(cursor);
          return pages[Math.min(polls++, pages.length - 1)];
        },
        update: ({ id }) => {
          delivered.push(id);
        },
        should_stop: () => polls > pages.length,
      })
    );

    return delivered;
  };

  it('are short texts that keep the type of each key', async () => {
    const checkpoint = makeCheckpoint();
    const items = [
      edited(7, BASE),
      edited('7', BASE + 1),
      edited('#7 a\u0020b', BASE + 2),
      edited(-1.5, BASE + 3),
      edited('', BASE + 4),
      edited(undefined, BASE + 5),
      edited('before 1970', -1000),
    ];
    await expect(poll([items], checkpoint)).resolves.toEqual([]);
    expect(checkpoint.state).toEqual({
      version: 1,
      seen: [
        `${BASE}#7`,
        `${BASE + 1} 7`,
        `${BASE + 2} #7 a b`,
        `${BASE + 3}#-1.5`,
        `${BASE + 4} `,
        `${BASE + 5}`,
        '-1000 before 1970',
      ],
    });
    // and each one is found again after a restart, also when the state went through the host
    checkpoint.state = throughHost(checkpoint.state);
    await expect(poll([items], checkpoint)).resolves.toEqual([]);
    const later = items.map(({ id }, i) => edited(id, BASE + 100 + i));
    await expect(poll([later], checkpoint)).resolves.toEqual(items.map(({ id }) => id));
  });

  it('are read from a position that was stored with pairs, also with whole long keys', async () => {
    const long = 'AAMkAGI2TG93AAA='.repeat(9);
    const checkpoint = makeCheckpoint({
      version: 1,
      edits: [
        ['a', BASE],
        [3, BASE],
        [long, BASE],
      ],
    });
    const items = [edited('a', BASE), edited(3, BASE), edited(long, BASE)];
    await expect(poll([items], checkpoint)).resolves.toEqual([]);
    await expect(
      poll([[...items.slice(0, 2), edited(long, BASE + 1)]], checkpoint)
    ).resolves.toEqual([long]);
    expect(checkpoint.state).toEqual({
      version: 1,
      seen: [
        `${BASE} a`,
        `${BASE}#3`,
        expect.stringMatching(new RegExp(`^${BASE + 1} #[A-Za-z0-9+/]{24}$`)),
      ],
    });
  });

  it('do not lose the other ones when a stored pair has no time', async () => {
    const checkpoint = makeCheckpoint({
      version: 1,
      edits: [
        ['a', BASE],
        ['b', null],
      ],
    });
    await expect(poll([[edited('a', BASE + 1)]], checkpoint)).resolves.toEqual(['a']);
    expect(checkpoint.state!.seen).toEqual([`${BASE + 1} a`, 'NaN b']);
    await expect(poll([[edited('a', BASE + 1)]], checkpoint)).resolves.toEqual([]);
  });

  it.each([[['no time']], [[null]], [['12:a']], 'text'])(
    'that cannot be read (%j) are replaced by a fresh baseline',
    async (seen) => {
      const checkpoint = makeCheckpoint({ version: 1, seen });
      await expect(poll([[edited('a', BASE)]], checkpoint)).resolves.toEqual([]);
      expect(checkpoint.state).toEqual({ version: 1, seen: [`${BASE} a`] });
    }
  );

  it.each([
    ['a number', (n: number) => n],
    ['36 characters', (n: number) => String(n).padStart(36, '0')],
    ['40 characters', (n: number) => String(n).padStart(40, '0')],
    ['152 characters', (n: number) => String(n).padStart(152, '0')],
    ['characters of several bytes', (n: number) => 'ключ'.repeat(9) + n],
  ])('fit into 64 KB for 1,000 items whose key is %s', async (_name, keyOf) => {
    const checkpoint = makeCheckpoint();
    const items = Array.from({ length: 1200 }, (_, i) => edited(keyOf(i), BASE + i));
    await poll([items], checkpoint);
    expect(checkpoint.state!.seen).toHaveLength(1000);
    expect(checkpoint.state!.evicted).toBeUndefined();
    expect(Buffer.byteLength(JSON.stringify(checkpoint.state))).toBeLessThan(64 * 1024);
  });

  it('are the newest ones that fit if more are kept, and the newest other one counts as evicted', async () => {
    const checkpoint = makeCheckpoint();
    const items = Array.from({ length: 5000 }, (_, i) => edited(i, BASE + i));
    await poll([items], checkpoint, { retainWindowMs: 3600_000 });
    const { seen, evicted } = checkpoint.state as { seen: string[]; evicted: [number, number] };
    expect(seen.length).toBeGreaterThan(2000);
    expect(seen.length).toBeLessThan(5000);
    expect(seen[seen.length - 1]).toBe(`${BASE + 4999}#4999`);
    expect(evicted).toEqual([5000 - seen.length - 1, BASE + 5000 - seen.length - 1]);
    expect(JSON.stringify(checkpoint.state).length).toBeLessThan(64 * 1024);

    // after a restart the cursor names it, so that a trigger that asks for a time does not list it again
    const cursors: any[] = [];
    await poll([[]], checkpoint, { retainWindowMs: 3600_000, cursors });
    expect(cursors[0]).toMatchObject({
      sinceMs: BASE + 4999,
      lastId: 4999,
      evictedCursor: { sinceMs: evicted[1], lastId: evicted[0] },
    });
    expect(cursors[0].seenEditsInWindow).toHaveLength(seen.length);
  });
});

describe('a trigger that asks for the items after a time', () => {
  /** A service that lists what was created at or after the time that the trigger asks for. */
  const makeService = () => {
    const items: ITestItem[] = [];
    const asked: number[] = [];
    let from = Date.now();

    return {
      asked,
      create: (id: string) => {
        items.push({ id, created: Date.now() });
      },
      restart: () => {
        from = Date.now();
      },
      updateLastPollTime: (time: Date) => {
        from = time.getTime();
      },
      getItems: async () => {
        asked.push(from);
        return items.filter(({ created }) => created >= from).reverse();
      },
    };
  };
  type TService = ReturnType<typeof makeService>;

  /** Runs the trigger as it starts: it asks for what is created from now on. */
  const start = async (
    service: TService,
    checkpoint: TTestCheckpoint,
    polls: number,
    update: (item: ITestItem) => void | Promise<void> = () => undefined
  ): Promise<string[]> => {
    const delivered: string[] = [];
    const last = service.asked.length + polls;
    service.restart();

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        listLimit: Infinity,
        getItems: service.getItems,
        updateLastPollTime: service.updateLastPollTime,
        update: async (item) => {
          await update(item);
          delivered.push(item.id);
        },
        should_stop: () => service.asked.length >= last,
      })
    );

    return delivered;
  };
  const pause = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

  it('delivers an item that is created while others are delivered', async () => {
    const service = makeService();
    let first = true;
    const checkpoint = makeCheckpoint();
    // the baseline knows nothing
    await start(service, checkpoint, 1);
    service.create('a');

    const delivered = await start(service, checkpoint, 4, async () => {
      if (first) {
        first = false;
        service.create('b');
        // the time after the delivery is a later one
        await pause();
      }
    });

    expect(delivered).toEqual(['a', 'b']);
  });

  it('delivers the items that are created while it is stopped', async () => {
    const service = makeService();
    const checkpoint = makeCheckpoint();

    await start(service, checkpoint, 1);
    await pause();
    service.create('a');
    await pause();
    service.create('b');
    await pause();

    await expect(start(service, checkpoint, 3)).resolves.toEqual(['a', 'b']);
    // and only once
    await expect(start(service, checkpoint, 3)).resolves.toEqual([]);
  });

  it('asks from the time when the last complete poll began', async () => {
    const service = makeService();
    const checkpoint = makeCheckpoint();
    await start(service, checkpoint, 4);

    const { lastPollTime } = checkpoint.state!;
    await pause();
    await start(service, checkpoint, 1);

    expect(service.asked).toHaveLength(5);
    expect(new Date(service.asked[4]).toISOString()).toBe(lastPollTime);
    // each poll moves the time on
    expect(service.asked[3]).toBeGreaterThan(service.asked[2]);
  });

  it('asks from the same time again after a poll that failed or was stopped', async () => {
    const service = makeService();
    const checkpoint = makeCheckpoint();
    await start(service, checkpoint, 1);
    const { lastPollTime } = checkpoint.state!;
    await pause();
    ['a', 'b', 'c'].forEach(service.create);

    let calls = 0;
    const failing = start(service, checkpoint, 2, () => {
      if (++calls === 2) {
        throw new Error('failed');
      }
    });
    await expect(failing).resolves.toEqual(['a']);
    expect(checkpoint.state).toMatchObject({ delivered: ['a'], lastPollTime });

    await expect(start(service, checkpoint, 2)).resolves.toEqual(['b', 'c']);
    const asked = service.asked.slice(1).map((time) => new Date(time).toISOString());
    expect(asked.slice(0, 3)).toEqual([lastPollTime, lastPollTime, lastPollTime]);
    // the poll that delivered the rest moves the time on
    expect(asked[3] > lastPollTime).toBe(true);
  });

  it('starts from now on with a position that has no time or an unknown one', async () => {
    for (const lastPollTime of [undefined, 'x', null]) {
      const service = makeService();
      const checkpoint = makeCheckpoint({ version: 1, delivered: ['old'], lastPollTime });
      service.create('before');
      await pause(5);
      const now = Date.now();

      await expect(start(service, checkpoint, 2)).resolves.toEqual([]);
      expect(service.asked[0]).toBeGreaterThanOrEqual(now);
      expect(checkpoint.state?.delivered).toEqual(['old']);
      expect(new Date(checkpoint.state?.lastPollTime).getTime()).toBeGreaterThanOrEqual(now);
    }
  });

  it('stores no time and no quiet poll for a trigger that does not ask for a time', async () => {
    const checkpoint = makeCheckpoint();
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        listLimit: Infinity,
        getItems: async () => {
          ++polls;
          return [{ id: 'a', created: 1 }];
        },
        update: () => undefined,
        should_stop: () => polls > 4,
      })
    );

    expect(checkpoint.saved).toEqual([{ version: 1, delivered: ['a'] }]);
  });
});

describe('a trigger that reports changes without knowing their time', () => {
  type TRecord = { id: string; content: string };
  const at = (content: string, id = 'a'): TRecord => ({ id, content });

  /** Polls lists of changed items, and returns what was delivered as `id:content`. */
  const pollContent = async (
    lists: TRecord[][],
    checkpoint = makeCheckpoint(),
    update: (item: TRecord) => void = () => undefined
  ): Promise<string[]> => {
    const delivered: string[] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<TRecord>({
        trigger_name: 'test',
        uniqueField: 'id',
        listLimit: Infinity,
        contentOf: ({ content }) => content,
        getItems: async () => lists[Math.min(polls++, lists.length - 1)],
        update: (item) => {
          update(item);
          delivered.push(`${item.id}:${item.content}`);
        },
        should_stop: () => polls > lists.length,
      })
    );

    return delivered;
  };

  it('delivers each change, also one back to an earlier content', async () => {
    const lists = [[], [at('open')], [at('done')], [at('open')], []];
    await expect(pollContent(lists)).resolves.toEqual(['a:open', 'a:done', 'a:open']);
  });

  it('delivers a change once that is listed twice, also after a restart', async () => {
    const checkpoint = makeCheckpoint();
    const lists = [[], [at('open')], [at('open')], [at('open'), at('open', 'b')]];
    await expect(pollContent(lists, checkpoint)).resolves.toEqual(['a:open', 'b:open']);
    await expect(pollContent([[at('open')], []], checkpoint)).resolves.toEqual([]);
    await expect(pollContent([[at('done')], []], checkpoint)).resolves.toEqual(['a:done']);
  });

  it('keeps one content of each item, and tells items with similar IDs apart', async () => {
    const checkpoint = makeCheckpoint();
    const ids = ['a', 'ab', 'a b', 'x'.repeat(40), 'y'.repeat(150), 'ü'];
    const list = (content: string) => ids.map((id) => at(content, id));

    await expect(
      pollContent([[], list('1'), list('2'), list('1'), []], checkpoint)
    ).resolves.toHaveLength(3 * ids.length);
    expect(checkpoint.state?.delivered).toHaveLength(ids.length);
    await expect(pollContent([list('1'), []], checkpoint)).resolves.toEqual([]);
  });

  it('delivers a change again whose delivery failed', async () => {
    let fails = true;
    const lists = [[], [at('open')], [at('done')], [at('done')], []];
    const failing = pollContent(lists, makeCheckpoint(), ({ content }) => {
      if (content === 'done' && fails) {
        fails = false;
        throw new Error('failed');
      }
    });
    await expect(failing).resolves.toEqual(['a:open', 'a:done']);
  });

  it('takes the items of the first list as known, and none of a position with IDs only', async () => {
    await expect(pollContent([[at('open')], [at('open')], []])).resolves.toEqual([]);
    const before = makeCheckpoint({ version: 1, delivered: ['a'] });
    await expect(pollContent([[at('open')], []], before)).resolves.toEqual(['a:open']);
  });

  it('stores 1,000 items with the longest kept IDs in less than 64 KB', async () => {
    const checkpoint = makeCheckpoint();
    const items = Array.from({ length: 1000 }, (_, i) => at('open', `${i}`.padStart(40, 'x')));
    await pollContent([items, []], checkpoint);
    const { delivered } = checkpoint.state as { delivered: string[] };
    expect(delivered).toHaveLength(1000);
    // the host adds 4 bytes to each text
    expect(delivered.reduce((size, key) => size + key.length + 4, 0)).toBeLessThan(64 * 1024);
  });
});

describe('a trigger that does not list all items', () => {
  const LIMIT = 50;

  /** Items with the given numbers, in this order. */
  const items = (...numbers: number[]): ITestItem[] =>
    numbers.map((n) => ({ id: `i${n}`, created: n }));

  /** The numbers from `first` down to `last`. */
  const down = (first: number, last: number): number[] =>
    Array.from({ length: first - last + 1 }, (_, i) => first - i);

  /** Polls once per given list, goes on with the last one, and returns the IDs that were delivered. */
  const poll = async (
    lists: ITestItem[][],
    options: { listLimit?: number; listVersion?: number; previousListLimit?: number },
    checkpoint = makeCheckpoint()
  ): Promise<string[]> => {
    const delivered: string[] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => lists[Math.min(polls++, lists.length - 1)],
        update: (item) => {
          delivered.push(item.id);
        },
        // asked before each delivery, too: the last list is polled in full at least once
        should_stop: () => polls > lists.length + 1,
        ...options,
      })
    );

    return delivered;
  };

  describe('with the newest items first', () => {
    const options = { listLimit: LIMIT };
    const first = items(...down(60, 11));

    it('delivers new items', async () => {
      await expect(poll([first, items(...down(62, 13))], options)).resolves.toEqual(['i61', 'i62']);
    });

    it('does not deliver the items that move up when others are deleted', async () => {
      // 58 and 57 are deleted, then 11, the oldest of the first list
      const after = items(60, 59, ...down(56, 9));
      const last = items(60, 59, ...down(56, 12), 10, 9, 8);
      await expect(poll([first, after, last], options)).resolves.toEqual([]);
    });

    it('tells new items from the ones that move up in the same poll', async () => {
      const after = items(62, 61, 60, ...down(56, 10));
      expect(after).toHaveLength(LIMIT);
      await expect(poll([first, after], options)).resolves.toEqual(['i61', 'i62']);
    });

    it('delivers an item that appears between others', async () => {
      const gap = items(...down(60, 41), ...down(39, 10));
      await expect(poll([gap, first], options)).resolves.toEqual(['i40']);
    });

    it('delivers everything in a list that has nothing known', async () => {
      const after = items(...down(120, 71));
      await expect(poll([first, after], options)).resolves.toEqual(
        after.map(({ id }) => id).reverse()
      );
    });

    it('delivers an item at the end of a list that is not full, since all items are listed', async () => {
      const lists = [items(...down(48, 1)), items(...down(48, 1), 0)];
      await expect(poll(lists, options)).resolves.toEqual(['i0']);
    });

    it('does not deliver the items that move up when the list is no longer full', async () => {
      const checkpoint = makeCheckpoint();
      const after = items(...down(60, 31), 12, 11, 10, 9);
      await expect(poll([first, after, after], options, checkpoint)).resolves.toEqual([]);
      // the position tells it, too
      await expect(poll([first], options, checkpoint)).resolves.toEqual([]);
      expect(checkpoint.state).toMatchObject({ full: true });
      await expect(poll([after], options, checkpoint)).resolves.toEqual([]);
    });

    it('delivers items that move up without a limit', async () => {
      await expect(poll([first, items(...down(59, 10))], {})).resolves.toEqual(['i10']);
    });
  });

  describe('with the last edited items first', () => {
    /** Items with the given numbers, each edited at the time with its number, or at the one given. */
    const edited = (...numbers: (number | [number, number])[]): ITestItem[] =>
      numbers.map((n) => {
        const [id, time] = Array.isArray(n) ? n : [n, n];
        return { id: `i${id}`, created: 0, edited: time };
      });
    const first = edited(...down(60, 11));

    const pollEdits = async (
      lists: ITestItem[][],
      options: { listLimit?: number } = { listLimit: LIMIT },
      checkpoint = makeCheckpoint()
    ): Promise<string[]> => {
      const delivered: string[] = [];
      let polls = 0;

      await runWithTriggerCheckpoint(checkpoint, () =>
        pollUpdatedItemsForTrigger<ITestItem>({
          trigger_name: 'test',
          uniqueField: 'id',
          updatedDateField: 'edited',
          getItems: async () => lists[Math.min(polls++, lists.length - 1)],
          update: (item) => {
            delivered.push(`${item.id}@${item.edited}`);
          },
          should_stop: () => polls > lists.length + 1,
          ...options,
        })
      );

      return delivered;
    };

    it('delivers edits', async () => {
      const after = edited([20, 62], [5, 61], ...down(60, 21), ...down(19, 12));
      await expect(pollEdits([first, after])).resolves.toEqual(['i5@61', 'i20@62']);
    });

    it('does not deliver the items that move up when others are deleted', async () => {
      const after = edited(60, 59, ...down(56, 9));
      const last = edited(60, 59, ...down(56, 12), 10, 9, 8);
      await expect(pollEdits([first, after, last])).resolves.toEqual([]);
    });

    it('delivers the next edit of an item that has moved up', async () => {
      const after = edited(60, 59, ...down(56, 9));
      const last = edited([9, 70], 60, 59, ...down(56, 10));
      await expect(pollEdits([first, after, last])).resolves.toEqual(['i9@70']);
    });

    it('does not deliver the items that move up when the list is no longer full, also after a restart', async () => {
      const checkpoint = makeCheckpoint();
      await expect(pollEdits([first], undefined, checkpoint)).resolves.toEqual([]);
      const after = edited(...down(60, 58), ...down(40, 10));
      await expect(pollEdits([after], undefined, checkpoint)).resolves.toEqual([]);
    });

    it('delivers everything in a list that has nothing known', async () => {
      const after = down(120, 71);
      await expect(pollEdits([first, edited(...after)])).resolves.toEqual(
        after.reverse().map((n) => `i${n}@${n}`)
      );
    });

    it('delivers an old edit if all items are listed', async () => {
      const lists = [edited(...down(48, 2)), edited(...down(48, 1))];
      await expect(pollEdits(lists)).resolves.toEqual(['i1@1']);
    });

    it('delivers items that move up without a limit', async () => {
      const after = edited(60, 59, ...down(56, 9));
      await expect(pollEdits([first, after], {})).resolves.toEqual(['i9@9', 'i10@10']);
    });
  });

  describe('after its list has changed', () => {
    const options = { listVersion: 2 };
    const stored = (...numbers: number[]) =>
      makeCheckpoint({ version: 1, delivered: items(...numbers).map(({ id }) => id) });
    const up = (count: number): number[] => down(count, 1).reverse();

    it('takes the items that were not listed before as delivered, once', async () => {
      const checkpoint = stored(...up(50));
      const lists = [items(...up(60)), items(...up(61))];

      await expect(poll(lists, options, checkpoint)).resolves.toEqual(['i61']);
      expect(checkpoint.saved[0].listVersion).toBe(2);
      expect(checkpoint.saved[0].delivered).toHaveLength(60);

      // the position is known now: what was created while the trigger was down is new
      await expect(poll([items(...up(62))], options, checkpoint)).resolves.toEqual(['i62']);
    });

    it('goes on from its position if all items were listed before', async () => {
      const checkpoint = stored(...up(49));
      await expect(poll([items(...up(50))], options, checkpoint)).resolves.toEqual(['i50']);
      expect(checkpoint.state).toMatchObject({ version: 1, listVersion: 2 });
    });

    it('takes a full list as delivered, since there can be more items', async () => {
      const lists = [items(...down(80, 31)), items(...down(81, 32))];
      const own = { ...options, listLimit: LIMIT };
      await expect(poll(lists, own, stored(...up(50)))).resolves.toEqual(['i81']);
    });

    it('knows another limit of the list before', async () => {
      const own = { ...options, previousListLimit: 100 };
      await expect(poll([items(...up(60))], own, stored(...up(59)))).resolves.toEqual(['i60']);
      await expect(poll([items(...up(101))], own, stored(...up(59)))).resolves.toEqual([]);
    });

    it('is not asked for the list a second time without a change', async () => {
      const checkpoint = makeCheckpoint({ version: 1, listVersion: 2, delivered: ['i1'] });
      const getItems = jest.fn().mockResolvedValue(items(1, 2));
      await runWithTriggerCheckpoint(checkpoint, () =>
        pollCreatedItemsForTrigger<ITestItem>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems,
          update: () => undefined,
          should_stop: () => getItems.mock.calls.length > 0,
          ...options,
        })
      );
      expect(getItems).toHaveBeenCalledTimes(1);
    });

    it('takes no position if the first look fails, and looks again', async () => {
      const checkpoint = stored(...up(50));
      const delivered: string[] = [];
      let looks = 0;
      await runWithTriggerCheckpoint(checkpoint, () =>
        pollCreatedItemsForTrigger<ITestItem>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems: async () => {
            if (++looks === 1) {
              throw new Error('upstream unavailable');
            }
            return items(...up(looks < 4 ? 60 : 61));
          },
          update: (item) => {
            delivered.push(item.id);
          },
          should_stop: () => looks > 4,
          ...options,
        })
      );
      expect(delivered).toEqual(['i61']);
    });
  });

  it('keeps the keys of all listed items, however many they are', async () => {
    const checkpoint = makeCheckpoint();
    const many = items(...down(1500, 1));
    const lists = [many, items(...down(1501, 1)), items(...down(1501, 1))];
    await expect(poll(lists, {}, checkpoint)).resolves.toEqual(['i1501']);
    expect(checkpoint.state?.delivered).toHaveLength(1501);
    await expect(poll([items(...down(1502, 1))], {}, checkpoint)).resolves.toEqual(['i1502']);
  });

  it('drops the oldest keys of items that are not listed any more', async () => {
    const checkpoint = makeCheckpoint({
      version: 1,
      delivered: items(...down(1000, 1).reverse()).map(({ id }) => id),
    });
    await poll([items(1003, 1002, 1001, 2, 1)], {}, checkpoint);
    const { delivered } = checkpoint.state as { delivered: string[] };
    expect(delivered).toHaveLength(1000);
    // still listed: 1 and 2; not listed: 3 to 1000, of which the first three are dropped
    expect(delivered.slice(0, 3)).toEqual(['i1', 'i2', 'i6']);
    expect(delivered.slice(-3)).toEqual(['i1001', 'i1002', 'i1003']);
  });
});

describe('pollUpdatedItemsForTrigger', () => {
  it('delivers edits oldest-first and resumes from a checkpoint', async () => {
    const delivered: string[] = [];
    let polls = 0;
    const checkpoint = makeCheckpoint({ version: 1, edits: [['a', 1000]] });

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        updatedDateField: 'updated',
        getItems: async () => {
          polls++;
          return [
            { id: 'c', created: 0, updated: new Date(3000).toISOString() },
            { id: 'a', created: 0, updated: new Date(2000).toISOString() },
            { id: 'b', created: 0, updated: new Date(1500).toISOString() },
          ];
        },
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > 1,
      })
    );

    // 'a' was last seen at 1000 and has since been edited, so it is delivered again; ordering is by
    // edit time, so the oldest edit comes first
    expect(delivered).toEqual(['b', 'a', 'c']);
  });

  it('keeps polling after an update fails', async () => {
    const delivered: string[] = [];
    let polls = 0;
    let failed = false;

    await pollUpdatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      updatedDateField: 'updated',
      getItems: async () =>
        polls++ === 0 ? [] : [{ id: 'a', created: 0, updated: new Date(2000).toISOString() }],
      update: (item) => {
        if (!failed) {
          failed = true;
          throw new Error('transient failure');
        }
        delivered.push(item.id);
      },
      should_stop: () => polls > 4,
    });

    expect(failed).toBe(true);
    expect(delivered).toEqual(['a']);
  });

  it('does not fire false events for unchanged items with volatile fields (e.g. Notion signed URLs)', async () => {
    const delivered: string[] = [];
    let polls = 0;

    await pollUpdatedItemsForTrigger<ITestItem & { file_url: string; expiry_time: string }>({
      trigger_name: 'test-volatile-fields',
      uniqueField: 'id',
      updatedDateField: 'updated',
      getItems: async () => {
        polls++;
        return [
          {
            id: 'page-1',
            created: 0,
            updated: new Date(5000).toISOString(),
            file_url: `https://files.example.com/signed?sig=poll-${polls}`,
            expiry_time: new Date(10_000 + polls * 1000).toISOString(),
          },
        ];
      },
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls >= 4,
    });

    expect(polls).toBeGreaterThanOrEqual(4);
    expect(delivered).toEqual([]);
  });

  it('passes and advances (sinceMs, lastId) cursor across same-timestamp bursts', async () => {
    const delivered: Array<string | number> = [];
    const seenCursors: Array<{ sinceMs: number; lastId?: string | number } | undefined> = [];
    let polls = 0;

    await pollUpdatedItemsForTrigger<{ id: number; updated: string }>({
      trigger_name: 'test-cursor-advance',
      uniqueField: 'id',
      updatedDateField: 'updated',
      getItems: async (cursor) => {
        seenCursors.push(cursor);
        polls++;
        if (polls === 1) {
          return [{ id: 1, updated: new Date(5000).toISOString() }];
        }
        if (polls === 2) {
          return [
            { id: 2, updated: new Date(6000).toISOString() },
            { id: 3, updated: new Date(6000).toISOString() },
          ];
        }
        return [{ id: 4, updated: new Date(6000).toISOString() }];
      },
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => delivered.length >= 3,
    });

    expect(seenCursors[0]).toBeUndefined();
    expect(seenCursors[1]).toEqual({ sinceMs: 5000, lastId: 1 });
    expect(seenCursors[2]).toEqual({ sinceMs: 6000, lastId: 3 });
    expect(delivered).toEqual([2, 3, 4]);
  });
});

describe('withCheckpointSupport', () => {
  const makeAction = (event_function: any): any => ({
    app: 'test',
    action: 'test',
    action_code: 1,
    event_function,
  });

  it('propagates the return value of an async event function', async () => {
    // the Qore side awaits the returned promise; discarding it would let the host treat the event
    // function as already finished and would swallow a rejection
    let finished = false;
    const wrapped: any = withCheckpointSupport(
      makeAction(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        finished = true;
        return 'result';
      })
    );

    const returned = wrapped.event_function(
      {},
      () => {},
      () => false,
      undefined
    );

    expect(returned).toBeInstanceOf(Promise);
    expect(finished).toBe(false);
    await expect(returned).resolves.toBe('result');
    expect(finished).toBe(true);
  });

  it('propagates a rejection rather than swallowing it', async () => {
    const wrapped: any = withCheckpointSupport(
      makeAction(async () => {
        throw new Error('event function failed');
      })
    );

    await expect(
      wrapped.event_function(
        {},
        () => {},
        () => false,
        undefined
      )
    ).rejects.toThrow('event function failed');
  });

  it('publishes the checkpoint to the event function and anything it calls', async () => {
    const checkpoint = makeCheckpoint({ version: 1, delivered: ['x'] });
    let seenInside: any;
    let seenAfterAwait: any;

    const wrapped: any = withCheckpointSupport(
      makeAction(async () => {
        seenInside = getTriggerCheckpoint();
        await new Promise((resolve) => setTimeout(resolve, 5));
        // the store must still resolve after an await, since a poller reads it deep in its own stack
        seenAfterAwait = getTriggerCheckpoint();
      })
    );

    await wrapped.event_function(
      {},
      () => {},
      () => false,
      checkpoint
    );

    expect(seenInside).toBe(checkpoint);
    expect(seenAfterAwait).toBe(checkpoint);
  });

  it('leaves an action without an event function untouched', () => {
    const action: any = { app: 'test', action: 'test', action_code: 0 };

    expect(withCheckpointSupport(action)).toBe(action);
  });

  it('ignores a fourth argument that is not a checkpoint API', async () => {
    let seen: any = 'unset';
    const wrapped: any = withCheckpointSupport(
      makeAction(async () => {
        seen = getTriggerCheckpoint();
      })
    );

    await wrapped.event_function(
      {},
      () => {},
      () => false,
      { bogus: true }
    );

    expect(seen).toBeUndefined();
  });
});

describe('checkpoint key versions', () => {
  // newest first, as a "latest N" API returns
  const page: ITestItem[] = [
    { id: 'b', created: 20 },
    { id: 'a', created: 10 },
  ];

  /** One cycle of created-item polling against `page`, under the given checkpoint and key version. */
  const pollCreated = (
    checkpoint: ITriggerCheckpoint,
    keyVersion: number | undefined,
    delivered: string[],
    items: ITestItem[] = page
  ) => {
    let polls = 0;

    return runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        keyVersion,
        getItems: async () => {
          polls++;
          return items;
        },
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > 1,
      })
    );
  };

  it('resumes from a checkpoint stored under the same key version', async () => {
    const delivered: string[] = [];
    const checkpoint = makeCheckpoint({ version: 1, keyVersion: 2, delivered: ['a'] });

    await pollCreated(checkpoint, 2, delivered);

    expect(delivered).toEqual(['b']);
    expect(checkpoint.saved.at(-1)).toEqual({ version: 1, keyVersion: 2, delivered: ['a', 'b'] });
  });

  it('discards a checkpoint stored under an older key and takes a fresh baseline', async () => {
    const delivered: string[] = [];
    // the stored values were taken from another field: resuming would report every item as new
    const checkpoint = makeCheckpoint({ version: 1, delivered: ['old-key-value'] });

    await pollCreated(checkpoint, 2, delivered);

    expect(delivered).toEqual([]);
    // the baseline replaces the stale state, under the key version it was taken with
    expect(checkpoint.saved).toEqual([{ version: 1, keyVersion: 2, delivered: ['b', 'a'] }]);
  });

  it('discards a checkpoint stored under a newer key than the trigger states', async () => {
    const delivered: string[] = [];
    const checkpoint = makeCheckpoint({ version: 1, keyVersion: 2, delivered: ['a'] });

    await pollCreated(checkpoint, undefined, delivered);

    expect(delivered).toEqual([]);
    expect(checkpoint.saved).toEqual([{ version: 1, delivered: ['b', 'a'] }]);
  });

  it('stores the baseline, so a restart before the first delivery resumes from it', async () => {
    const delivered: string[] = [];
    const checkpoint = makeCheckpoint();

    await pollCreated(checkpoint, undefined, delivered);

    expect(delivered).toEqual([]);
    expect(checkpoint.saved).toEqual([{ version: 1, delivered: ['b', 'a'] }]);

    // the restart: 'c' arrived in between, and only it is delivered
    await pollCreated(checkpoint, undefined, delivered, [{ id: 'c', created: 30 }, ...page]);

    expect(delivered).toEqual(['c']);
  });

  describe('with the keys that the items had before', () => {
    const items = ['d', 'c', 'b', 'a'].map((id) => ({ id, created: 0 }));

    /** The first list and one more under key version 2, in which the item `a` had the key `old-a` before. */
    const pollRenamed = async (
      checkpoint: ReturnType<typeof makeCheckpoint>,
      previousKeysOf: (items: ITestItem[]) => Promise<(string | undefined)[]>,
      getItems: () => ITestItem[] = () => items,
      listLimit = Infinity
    ) => {
      const delivered: string[] = [];
      let polls = 0;

      await runWithTriggerCheckpoint(checkpoint, () =>
        pollCreatedItemsForTrigger<ITestItem>({
          trigger_name: 'test',
          uniqueField: 'id',
          keyVersion: 2,
          listLimit,
          previousKeysOf,
          getItems: async () => {
            polls++;
            return getItems();
          },
          update: (item) => {
            delivered.push(item.id);
          },
          should_stop: () => polls > 2,
        })
      );

      return delivered;
    };
    const oldKeysOf = jest.fn(async (listed: ITestItem[]) => listed.map(({ id }) => `old-${id}`));

    beforeEach(() => oldKeysOf.mockClear());

    it('knows the delivered items under their new keys, and delivers the other ones', async () => {
      const checkpoint = makeCheckpoint({ version: 1, delivered: ['old-a', 'old-b', 'old-x'] });

      expect(await pollRenamed(checkpoint, oldKeysOf)).toEqual(['c', 'd']);
      // stored before anything is delivered, under the new keys only
      expect(checkpoint.saved[0]).toEqual({ version: 1, keyVersion: 2, delivered: ['b', 'a'] });
      expect(checkpoint.saved.at(-1)).toEqual({
        version: 1,
        keyVersion: 2,
        delivered: ['b', 'a', 'c', 'd'],
      });
      expect(oldKeysOf).toHaveBeenCalledTimes(1);

      // from then on the position has the new keys
      expect(await pollRenamed(checkpoint, oldKeysOf)).toEqual([]);
      expect(oldKeysOf).toHaveBeenCalledTimes(1);
    });

    it('delivers an item that had no key before', async () => {
      const checkpoint = makeCheckpoint({ version: 1, delivered: ['old-a', 'old-b', 'old-c'] });
      const keys = async () => [undefined, 'old-c', 'old-b', 'old-a'];

      expect(await pollRenamed(checkpoint, keys)).toEqual(['d']);
    });

    it('finds long keys, stored whole or as a hash', async () => {
      const long = (id: string) => `${id}-${'x'.repeat(150)}`;
      const keys = async (listed: ITestItem[]) => listed.map(({ id }) => long(id));
      const before = makeCheckpoint();
      let polls = 0;

      // a position of today's form with the old keys
      await runWithTriggerCheckpoint(before, () =>
        pollCreatedItemsForTrigger<ITestItem>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems: async () => {
            polls++;
            return ['b', 'a'].map((id) => ({ id: long(id), created: 0 }));
          },
          update: () => undefined,
          should_stop: () => polls > 1,
        })
      );

      const hashed = (before.saved.at(-1) as { delivered: string[] }).delivered;
      expect(hashed.every((key) => key.startsWith('#'))).toBe(true);

      for (const delivered of [hashed, [long('a'), long('b')]]) {
        expect(await pollRenamed(makeCheckpoint({ version: 1, delivered }), keys)).toEqual([
          'c',
          'd',
        ]);
      }
    });

    it('starts anew if the earlier keys cannot be read, or if none of them is known', async () => {
      const failing = async () => {
        throw new Error('no answer');
      };
      const others = async (listed: ITestItem[]) => listed.map(({ id }) => `other-${id}`);

      for (const keys of [failing, others]) {
        const checkpoint = makeCheckpoint({ version: 1, delivered: ['old-a', 'old-b'] });

        // all listed items at once would be reported otherwise, although most of them are old
        expect(await pollRenamed(checkpoint, keys)).toEqual([]);
        expect(checkpoint.saved).toEqual([
          { version: 1, keyVersion: 2, delivered: ['d', 'c', 'b', 'a'] },
        ]);
      }
    });

    it('delivers everything if nothing was there before', async () => {
      const checkpoint = makeCheckpoint({ version: 1, delivered: [] });

      expect(await pollRenamed(checkpoint, oldKeysOf)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('does not deliver the items that move up in a full list', async () => {
      const checkpoint = makeCheckpoint({ version: 1, full: true, delivered: ['old-b', 'old-c'] });

      // 'a' did not fit into the list before, and 'd' is new
      expect(await pollRenamed(checkpoint, oldKeysOf, undefined, 4)).toEqual(['d']);

      // the same if the list is no longer full
      const shorter = makeCheckpoint({ version: 1, full: true, delivered: ['old-b', 'old-c'] });

      expect(await pollRenamed(shorter, oldKeysOf, undefined, 5)).toEqual(['d']);
    });

    it('is not asked on a first start or without a change of the key', async () => {
      expect(await pollRenamed(makeCheckpoint(), oldKeysOf)).toEqual([]);
      expect(
        await pollRenamed(
          makeCheckpoint({ version: 1, keyVersion: 2, delivered: ['a', 'b', 'c'] }),
          oldKeysOf
        )
      ).toEqual(['d']);
      expect(oldKeysOf).not.toHaveBeenCalled();
    });

    it('looks again if the first list fails, and keeps the position until then', async () => {
      const checkpoint = makeCheckpoint({ version: 1, delivered: ['old-a', 'old-b', 'old-c'] });

      expect(
        await pollRenamed(checkpoint, oldKeysOf, () => {
          throw new Error('no list');
        })
      ).toEqual([]);
      expect(checkpoint.saved).toEqual([]);
      expect(await pollRenamed(checkpoint, oldKeysOf)).toEqual(['d']);
    });
  });

  it('applies the same rule to updated-item polling', async () => {
    const delivered: string[] = [];
    let polls = 0;
    const checkpoint = makeCheckpoint({ version: 1, edits: [['a', 1000]] });

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        updatedDateField: 'updated',
        keyVersion: 2,
        getItems: async () => {
          polls++;
          return [{ id: 'a', created: 0, updated: new Date(2000).toISOString() }];
        },
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > 1,
      })
    );

    // under the stored key 'a' would count as edited since 1000; under the new key it is the baseline
    expect(delivered).toEqual([]);
    expect(checkpoint.saved).toEqual([{ version: 1, keyVersion: 2, seen: ['2000 a'] }]);
  });

  it('retains edits within retainWindowMs when pruning past the item count cap', async () => {
    const delivered: number[] = [];
    let polls = 0;
    const baseMs = Date.parse('2026-12-05T10:00:00Z');
    const firstBatch: ITestItem[] = Array.from({ length: 300 }, (_, i) => ({
      id: `${i + 1}`,
      created: 0,
      updated: new Date(baseMs).toISOString(),
    }));
    const secondBatch: ITestItem[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `${1001 + i}`,
      created: 0,
      updated: new Date(baseMs + 10_000).toISOString(),
    }));

    await pollUpdatedItemsForTrigger<ITestItem>({
      trigger_name: 'test_retain_window',
      uniqueField: 'id',
      updatedDateField: 'updated',
      retainWindowMs: 60_000,
      getItems: async () => {
        polls++;
        if (polls === 1) {
          return [];
        }
        if (polls === 2) {
          return firstBatch;
        }
        if (polls === 3) {
          return secondBatch;
        }
        // Subsequent polls simulate an overlap sweep returning the first 300 items again
        return firstBatch;
      },
      update: (item) => {
        delivered.push(Number(item.id));
      },
      should_stop: () => polls >= 6,
    });

    expect(delivered).toHaveLength(1300);
    expect(new Set(delivered).size).toBe(1300);
  });

  it('caps retained entries at maxRetainedItems and saves once per poll on a 20,000-item burst', async () => {
    const delivered: number[] = [];
    let saveCount = 0;
    let maxSavedSize = 0;
    let stopEarly = false;
    const checkpoint: ITriggerCheckpoint = {
      get: () => undefined,
      set: (state: any) => {
        saveCount += 1;
        maxSavedSize = Math.max(maxSavedSize, state.seen.length);
        // Stop early instead of accumulating 20,000 full snapshots in memory if per-item saves regress
        if (saveCount > 50) {
          stopEarly = true;
        }
      },
    };
    let polls = 0;
    const baseMs = Date.parse('2026-12-05T10:00:00Z');
    const allItems: ITestItem[] = Array.from({ length: 20_000 }, (_, i) => ({
      id: `${i + 1}`,
      created: 0,
      updated: new Date(baseMs).toISOString(),
    }));

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<ITestItem>({
        trigger_name: 'test_capped_burst',
        uniqueField: 'id',
        updatedDateField: 'updated',
        retainWindowMs: 60_000,
        maxRetainedItems: 10_000,
        getItems: async () => {
          polls++;
          if (polls === 1) {
            return [];
          }
          const start = (polls - 2) * 500;
          return allItems.slice(start, start + 500);
        },
        update: (item) => {
          delivered.push(Number(item.id));
        },
        should_stop: () => stopEarly || polls >= 42,
      })
    );

    // 1 baseline save + 40 burst poll saves (not 20,001 per-item saves)
    expect(saveCount).toBeLessThanOrEqual(42);
    expect(maxSavedSize).toBeLessThanOrEqual(10_000);
    expect(maxSavedSize).toBeGreaterThan(2000);
    expect(delivered).toHaveLength(20_000);
    expect(new Set(delivered).size).toBe(20_000);
  });

  it('persists partial progress in finally when update throws mid-poll', async () => {
    const delivered: string[] = [];
    const checkpoint = makeCheckpoint({ version: 1, edits: [] });
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<ITestItem>({
        trigger_name: 'test_partial_finally_save',
        uniqueField: 'id',
        updatedDateField: 'updated',
        getItems: async () => {
          polls++;
          return [
            { id: 'a', created: 0, updated: new Date(1000).toISOString() },
            { id: 'b', created: 0, updated: new Date(2000).toISOString() },
          ];
        },
        update: (item) => {
          if (item.id === 'b') {
            throw new Error('boom on second item');
          }
          delivered.push(item.id);
        },
        should_stop: () => polls > 1,
      })
    );

    // 'a' was delivered before 'b' threw, so finally must persist 'a' (and not 'b')
    expect(delivered).toEqual(['a']);
    expect(checkpoint.saved).toHaveLength(1);
    expect(checkpoint.state).toEqual({ version: 1, seen: ['1000 a'] });
  });
});

describe('a first look that fails', () => {
  // the items that were there before the trigger started, newest first
  const old: ITestItem[] = [
    { id: 'o3', created: 30, updated: new Date(3000).toISOString() },
    { id: 'o2', created: 20, updated: new Date(2000).toISOString() },
    { id: 'o1', created: 10, updated: new Date(1000).toISOString() },
  ];

  /**
   * A source that stands in for an app's API: its first `failures` looks fail, and from the look given in `newAt`
   * on its page also holds the item `n1`; `extra` items join the page after the look given in their `at`.
   */
  const makeSource = (opts: {
    failures: number;
    newAt?: number;
    page?: ITestItem[];
    extra?: { at: number; item: ITestItem }[];
    newItem?: ITestItem;
  }) => {
    const source = { looks: 0, failed: 0 };
    const newItem = opts.newItem ?? {
      id: 'n1',
      created: 40,
      updated: new Date(4000).toISOString(),
    };
    const getItems = async (): Promise<ITestItem[]> => {
      const look = source.looks++;
      if (look < opts.failures) {
        source.failed++;
        throw new Error('upstream unavailable');
      }
      const extra = (opts.extra ?? []).filter((e) => look >= e.at).map((e) => e.item);
      const fresh = opts.newAt !== undefined && look >= opts.newAt ? [newItem] : [];
      return [...fresh, ...extra, ...(opts.page ?? old)];
    };
    return { source, getItems };
  };

  const pollCreated = (
    getItems: () => Promise<ITestItem[]>,
    delivered: string[],
    should_stop: () => boolean
  ) =>
    pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'first-look',
      uniqueField: 'id',
      getItems,
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop,
    });

  const pollUpdated = (
    getItems: () => Promise<ITestItem[]>,
    delivered: string[],
    should_stop: () => boolean
  ) =>
    pollUpdatedItemsForTrigger<ITestItem>({
      trigger_name: 'first-look',
      uniqueField: 'id',
      updatedDateField: 'updated',
      getItems,
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop,
    });

  const helpers = [
    ['pollCreatedItemsForTrigger', pollCreated],
    ['pollUpdatedItemsForTrigger', pollUpdated],
  ] as const;

  describe.each(helpers)('%s', (_name, poll) => {
    it.each([1, 3, 4])(
      'fails %i time(s), then reports nothing old and the next new item exactly once',
      async (failures) => {
        const delivered: string[] = [];
        // the first good look takes the position; the new item appears two looks later and stays listed
        const { source, getItems } = makeSource({ failures, newAt: failures + 2 });

        await poll(getItems, delivered, () => source.looks > failures + 5);

        expect(source.failed).toBe(failures);
        expect(delivered).toEqual(['n1']);
      }
    );

    it('does not report an item made while the looks failed: it is part of the first position', async () => {
      const delivered: string[] = [];
      // 'mid' is created after the first failed look, before the first good one
      const { source, getItems } = makeSource({
        failures: 2,
        newAt: 4,
        extra: [{ at: 1, item: { id: 'mid', created: 35, updated: new Date(3500).toISOString() } }],
      });

      await poll(getItems, delivered, () => source.looks > 6);

      expect(delivered).toEqual(['n1']);
    });

    // a guard as well as a check: the code before the repair also passes it
    it('reports nothing while every look fails until it is stopped, and takes the position after a restart', async () => {
      const delivered: string[] = [];
      const checkpoint = makeCheckpoint();
      const first = makeSource({ failures: Infinity });

      await runWithTriggerCheckpoint(checkpoint, () =>
        poll(first.getItems, delivered, () => first.source.looks >= 3)
      );

      // stopped while it had no position: no further look, nothing reported, nothing stored
      expect(first.source.looks).toBe(3);
      expect(delivered).toEqual([]);
      expect(checkpoint.saved).toEqual([]);

      // the restart: the source answers again and holds the old items; a new item appears later
      const second = makeSource({ failures: 0, newAt: 2 });
      await runWithTriggerCheckpoint(checkpoint, () =>
        poll(second.getItems, delivered, () => second.source.looks > 4)
      );

      expect(delivered).toEqual(['n1']);
    });

    it('a restart after a failed look takes the position again and reports nothing old', async () => {
      const delivered: string[] = [];
      const checkpoint = makeCheckpoint();
      const first = makeSource({ failures: 1 });

      // stopped right after the failed look
      await runWithTriggerCheckpoint(checkpoint, () =>
        poll(first.getItems, delivered, () => first.source.looks >= 1)
      );
      expect(delivered).toEqual([]);

      const second = makeSource({ failures: 1, newAt: 3 });
      await runWithTriggerCheckpoint(checkpoint, () =>
        poll(second.getItems, delivered, () => second.source.looks > 5)
      );

      expect(second.source.failed).toBe(1);
      expect(delivered).toEqual(['n1']);
    });

    it('reports the first item of a source whose first page is empty', async () => {
      const delivered: string[] = [];
      const { source, getItems } = makeSource({ failures: 1, newAt: 3, page: [] });

      await poll(getItems, delivered, () => source.looks > 5);

      expect(delivered).toEqual(['n1']);
    });

    it('does not change a trigger whose first look succeeds', async () => {
      const delivered: string[] = [];
      const { source, getItems } = makeSource({ failures: 0, newAt: 1 });

      await poll(getItems, delivered, () => source.looks > 3);

      expect(delivered).toEqual(['n1']);
      expect(source.looks).toBe(4);
    });
  });

  it.each([
    ['under another key version', { version: 1, keyVersion: 1, delivered: ['o1-old-key'] }],
    ['that is not recognized', { version: 2, delivered: ['o1'] }],
  ])(
    'pollCreatedItemsForTrigger: a failed first look with a checkpoint %s reports nothing old',
    async (_what, stored) => {
      const delivered: string[] = [];
      const checkpoint = makeCheckpoint(stored);
      const { source, getItems } = makeSource({ failures: 1, newAt: 3 });

      await runWithTriggerCheckpoint(checkpoint, () =>
        pollCreatedItemsForTrigger<ITestItem>({
          trigger_name: 'first-look',
          uniqueField: 'id',
          keyVersion: 2,
          getItems,
          update: (item) => {
            delivered.push(item.id);
          },
          should_stop: () => source.looks > 5,
        })
      );

      expect(source.failed).toBe(1);
      expect(delivered).toEqual(['n1']);
      // the baseline replaced the stale checkpoint, under the trigger's key version
      expect(checkpoint.saved[0]).toEqual({
        version: 1,
        keyVersion: 2,
        delivered: ['o3', 'o2', 'o1'],
      });
    }
  );

  it.each([
    ['under another key version', { version: 1, keyVersion: 1, edits: [['o1', 1000]] }],
    ['that is not recognized', { version: 2, edits: [['o1', 1000]] }],
  ])(
    'pollUpdatedItemsForTrigger: a failed first look with a checkpoint %s reports nothing old',
    async (_what, stored) => {
      const delivered: string[] = [];
      const checkpoint = makeCheckpoint(stored);
      const { source, getItems } = makeSource({ failures: 1, newAt: 3 });

      await runWithTriggerCheckpoint(checkpoint, () =>
        pollUpdatedItemsForTrigger<ITestItem>({
          trigger_name: 'first-look',
          uniqueField: 'id',
          updatedDateField: 'updated',
          keyVersion: 2,
          getItems,
          update: (item) => {
            delivered.push(item.id);
          },
          should_stop: () => source.looks > 5,
        })
      );

      expect(source.failed).toBe(1);
      expect(delivered).toEqual(['n1']);
      expect(checkpoint.saved[0]).toEqual(
        expect.objectContaining({
          version: 1,
          keyVersion: 2,
          seen: expect.arrayContaining(['1000 o1']),
        })
      );
    }
  );

  it('pollCreatedItemsForTrigger: with a stored position a failed first look loses nothing and repeats nothing', async () => {
    const delivered: string[] = [];
    // 'o1' and 'o2' were delivered before the restart; 'o3' and 'n1' arrived while the trigger was down
    const checkpoint = makeCheckpoint({ version: 1, delivered: ['o1', 'o2'] });
    const { source, getItems } = makeSource({ failures: 1, newAt: 0 });

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreated(getItems, delivered, () => source.looks > 4)
    );

    expect(source.failed).toBe(1);
    expect(delivered).toEqual(['o3', 'n1']);
    expect(checkpoint.state?.delivered).toEqual(expect.arrayContaining(['o1', 'o2', 'o3', 'n1']));
  });

  it('pollUpdatedItemsForTrigger: with a stored position a failed first look loses nothing and repeats nothing', async () => {
    const delivered: string[] = [];
    // 'o2' was edited at 2500 after the stored position, 'o1' and 'o3' were not; 'n1' is new
    const checkpoint = makeCheckpoint({
      version: 1,
      edits: [
        ['o1', 1000],
        ['o2', 1500],
        ['o3', 3000],
      ],
    });
    const { source, getItems } = makeSource({
      failures: 1,
      newAt: 0,
      page: [old[0], { ...old[1], updated: new Date(2500).toISOString() }, old[2]],
    });

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdated(getItems, delivered, () => source.looks > 4)
    );

    expect(source.failed).toBe(1);
    expect(delivered).toEqual(['o2', 'n1']);
  });
});

describe('poll warnings', () => {
  it('keeps state per run and tolerates a throwing host and malformed errors', () => {
    const reportPoll = jest.fn(() => {
      throw new Error('logger unavailable');
    });
    const checkpoint = { ...makeCheckpoint(), reportPoll };
    const first = runWithTriggerCheckpoint(checkpoint, createPollReporter);
    const second = runWithTriggerCheckpoint(checkpoint, createPollReporter);
    first.recovered();
    first.failed({ statusCode: 'not a number' });
    first.failed({
      get statusCode() {
        throw new Error('unreadable');
      },
    });
    second.failed(new Error('untrusted message'));
    first.recovered();
    first.recovered();
    expect(reportPoll.mock.calls).toEqual([[-2], [-2], [0]]);
  });

  it.each(['created', 'updated'])(
    'reports a failed first poll of %s items, and delivers nothing that was there before',
    async (kind) => {
      const reportPoll = jest.fn();
      const checkpoint = Object.assign(makeCheckpoint(), { reportPoll });
      const old = { id: 'old', created: 1, updated: '2026-01-01T00:00:00Z' };
      const added = { id: 'added', created: 2, updated: '2026-01-02T00:00:00Z' };
      const answers: (Error | ITestItem[])[] = [
        withRequestStatus(new Error('private app detail'), { statusCode: 401 }),
        withRequestStatus(new Error('private app detail'), { statusCode: 503 }),
        [old],
        [old],
        [added, old],
      ];
      const delivered: unknown[] = [];
      const opts = {
        trigger_name: 'synthetic_poll',
        uniqueField: 'id' as const,
        updatedDateField: 'updated' as const,
        getItems: async (): Promise<ITestItem[]> => {
          const answer = answers.shift();
          if (answer instanceof Error) {
            // nothing is stored while there is no position
            expect(checkpoint.state).toBeUndefined();
            throw answer;
          }
          return answer ?? [];
        },
        update: (item: ITestItem) => {
          delivered.push(item.id);
        },
        should_stop: () => delivered.length > 0,
      };
      await runWithTriggerCheckpoint(checkpoint, () =>
        kind === 'created'
          ? pollCreatedItemsForTrigger<ITestItem>(opts)
          : pollUpdatedItemsForTrigger<ITestItem>(opts)
      );
      expect(delivered).toEqual(['added']);
      expect(reportPoll.mock.calls).toEqual([[401], [503], [0]]);
    }
  );

  it.each(['created', 'updated'])('reports changes and recovery for %s items', async (kind) => {
    const { createServer } = await import('node:http');
    const { QorusRequest } = await import('@qoretechnologies/ts-toolkit');
    const replies = [401, 401, 503, 200, 200, 0, 0, 200, 401];
    const attempts = replies.length;
    // as outside services answer: JSON of their own, text, HTML, and nothing
    const bodies = ['{"error":"private detail"}', '[1]', 'private detail', '<h1>Error</h1>', ''];
    let polls = 0;
    const server = createServer((req, res) => {
      const status = replies.shift();
      if (!status) {
        req.socket.destroy();
        return;
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(status === 200 ? '[]' : bodies[replies.length % bodies.length]);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('expected a loopback port');
      const reportPoll = jest.fn();
      const checkpoint = { ...makeCheckpoint(), reportPoll };
      const opts = {
        trigger_name: 'synthetic_poll',
        uniqueField: 'id',
        updatedDateField: 'updated',
        getItems: async (): Promise<ITestItem[]> => {
          ++polls;
          try {
            await QorusRequest.get(
              { path: '/items' },
              { url: `http://127.0.0.1:${address.port}`, endpointId: 'synthetic' }
            );
          } catch (error) {
            throw withRequestStatus(new Error('private app detail'), error);
          }
          return [];
        },
        update: jest.fn(),
        should_stop: () => polls >= attempts,
      };
      await runWithTriggerCheckpoint(checkpoint, () =>
        kind === 'created'
          ? pollCreatedItemsForTrigger<ITestItem>(opts)
          : pollUpdatedItemsForTrigger<ITestItem>(opts)
      );
      expect(replies).toEqual([]);
      expect(reportPoll.mock.calls).toEqual([[401], [503], [0], [-1], [0], [401]]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('a stored position with large numbers', () => {
  // the numbers of many apps do not fit into 32 bits, and no time in milliseconds does
  const KEY = 85_746_065_432;
  const TIME = Date.parse('2026-12-05T10:00:00Z');

  it('comes back from the host with integers of another type only beyond the safe integers', () => {
    expect(throughHost({ delivered: [KEY, -KEY, 42, 'x'] })).toEqual({
      delivered: [KEY, -KEY, 42, 'x'],
    });
    expect(throughHost({ delivered: [Number.MAX_SAFE_INTEGER, 2 ** 53, -(2 ** 53)] })).toEqual({
      delivered: [Number.MAX_SAFE_INTEGER, BigInt(2 ** 53), -BigInt(2 ** 53)],
    });
    // no int holds 2^63: the host stores it as a float
    expect(throughHost({ delivered: [2 ** 63, -(2 ** 63), 2 ** 62] })).toEqual({
      delivered: [2 ** 63, -BigInt(2 ** 63), BigInt(2 ** 62)],
    });
  });

  it('is resumed by created-item polling', async () => {
    const delivered: number[] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(
      makeCheckpoint(throughHost({ version: 1, delivered: [KEY, KEY + 1] })),
      () =>
        pollCreatedItemsForTrigger<{ id: number }>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems: async () => {
            ++polls;
            return [{ id: KEY + 2 }, { id: KEY + 1 }, { id: KEY }];
          },
          update: (item) => {
            delivered.push(item.id);
          },
          should_stop: () => polls > 1,
        })
    );

    expect(delivered).toEqual([KEY + 2]);
  });

  it('is resumed with keys that are larger than the safe integers', async () => {
    // the app's id 9007199254740993 is this number in JavaScript, and is stored as such
    const large = [2 ** 53, 2 ** 53 + 2, 2 ** 62];
    const delivered: number[] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(
      makeCheckpoint(throughHost({ version: 1, delivered: large })),
      () =>
        pollCreatedItemsForTrigger<{ id: number }>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems: async () => {
            ++polls;
            return [{ id: 2 ** 53 + 4 }, ...large.map((id) => ({ id }))];
          },
          update: (item) => {
            delivered.push(item.id);
          },
          should_stop: () => polls > 1,
        })
    );

    expect(delivered).toEqual([2 ** 53 + 4]);
  });

  it('is resumed by updated-item polling', async () => {
    const delivered: number[] = [];
    const cursors: unknown[] = [];
    let polls = 0;
    const item = (id: number, time: number) => ({ id, updated: new Date(time).toISOString() });
    const checkpoint = makeCheckpoint(
      throughHost({
        version: 1,
        edits: [
          [KEY, TIME],
          [KEY + 1, TIME + 5],
        ],
        evicted: [KEY - 1, TIME - 5],
      })
    );

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<{ id: number; updated: string }>({
        trigger_name: 'test',
        uniqueField: 'id',
        updatedDateField: 'updated',
        getItems: async (cursor) => {
          cursors.push(cursor);
          ++polls;
          return [item(KEY, TIME), item(KEY + 1, TIME + 10)];
        },
        update: ({ id }) => {
          delivered.push(id);
        },
        should_stop: () => polls > 1,
      })
    );

    expect(delivered).toEqual([KEY + 1]);
    expect(cursors[0]).toMatchObject({ sinceMs: TIME + 5, lastId: KEY + 1 });
  });

  it('keeps a number that JavaScript cannot represent exactly', async () => {
    const checkpoint = makeCheckpoint({ version: 1, delivered: [2n ** 60n + 1n, 'a'] });
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<any>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => {
          ++polls;
          return [{ id: 'b' }];
        },
        update: () => undefined,
        should_stop: () => polls > 1,
      })
    );

    expect(checkpoint.saved.at(-1)?.delivered).toEqual([2n ** 60n + 1n, 'a', 'b']);
  });
});

describe('an item without a key in a trigger that keeps polling', () => {
  /** Runs a trigger over one item without a key from a stored state, and returns what it delivers and stores. */
  const run = async (poll: 'created' | 'updated', state?: any) => {
    const checkpoint = makeCheckpoint(throughHost(state));
    const events: any[] = [];
    let polls = 0;
    const opts = {
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () => {
        ++polls;
        return [{ name: 'no key', updated: '2026-12-23T12:00:00.000Z' }];
      },
      update: (item: any) => {
        events.push(item);
      },
      // the baseline and a complete poll, or only the poll if there is a stored state
      should_stop: () => polls > (state ? 1 : 2),
    };

    await runWithTriggerCheckpoint(checkpoint, () =>
      poll === 'created'
        ? pollCreatedItemsForTrigger<any>(opts)
        : pollUpdatedItemsForTrigger<any>({ ...opts, updatedDateField: 'updated' })
    );

    return { events, state: checkpoint.state, polls };
  };

  it.each(['created', 'updated'] as const)(
    'is not new after a restart (%s items)',
    async (poll) => {
      const first = await run(poll);
      expect(first).toMatchObject({ events: [], polls: 3 });
      expect(first.state).toBeDefined();
      expect(await run(poll, first.state)).toMatchObject({ events: [], polls: 2 });
    }
  );

  it('is still known as the newest evicted edit after a restart', async () => {
    const time = Date.parse('2026-12-23T12:00:00.000Z');
    const events: any[] = [];
    const cursors: any[] = [];
    // stored when the edit of the item without a key was evicted
    const checkpoint = makeCheckpoint(
      throughHost({ version: 1, edits: [['a', time + 5000]], evicted: [undefined, time] })
    );

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollUpdatedItemsForTrigger<any>({
        trigger_name: 'test',
        uniqueField: 'id',
        updatedDateField: 'updated',
        retainWindowMs: 3600_000,
        getItems: async (cursor) => {
          cursors.push(cursor);
          // as the triggers do: what is not newer than the evicted edit was delivered before
          return time > (cursor?.evictedCursor?.sinceMs ?? 0)
            ? [{ name: 'no key', updated: new Date(time).toISOString() }]
            : [];
        },
        update: (item) => {
          events.push(item);
        },
        should_stop: () => cursors.length > 0,
      })
    );

    expect(cursors[0]?.evictedCursor).toEqual({ sinceMs: time, lastId: undefined });
    expect(events).toEqual([]);
  });
});

describe('a failed first poll', () => {
  const failure = new Error('unavailable');

  it.each([
    ['without a checkpoint', undefined],
    ['with a checkpoint', makeCheckpoint()],
  ])('is tried again before created items are delivered, %s', async (_, checkpoint) => {
    const delivered: string[] = [];
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<ITestItem>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => {
          if (++polls <= 2) {
            throw failure;
          }

          // the third poll is the first good one: what it lists was there before
          return [
            ...(polls > 3 ? [{ id: 'new', created: 30 }] : []),
            { id: 'old-2', created: 20 },
            { id: 'old-1', created: 10 },
          ];
        },
        update: (item) => {
          delivered.push(item.id);
        },
        should_stop: () => polls > 4,
      })
    );

    expect(delivered).toEqual(['new']);

    if (checkpoint) {
      expect(checkpoint.saved[0]).toEqual({ version: 1, delivered: ['old-2', 'old-1'] });
    }
  });

  it.each([
    ['created', pollCreatedItemsForTrigger],
    ['updated', pollUpdatedItemsForTrigger],
  ])('is tried again after the usual interval, for %s items', async (_, run: any) => {
    jest.useFakeTimers();

    try {
      let stopped = false;
      const getItems = jest.fn().mockRejectedValue(failure);
      const done = run({
        trigger_name: 'test',
        uniqueField: 'id',
        updatedDateField: 'updated',
        getItems,
        update: jest.fn(),
        should_stop: () => stopped,
      });

      // the interval is 5 ms in these tests
      for (const polls of [1, 2, 3]) {
        await jest.advanceTimersByTimeAsync(polls === 1 ? 0 : 1);
        expect(getItems).toHaveBeenCalledTimes(polls);
        await jest.advanceTimersByTimeAsync(4);
        expect(getItems).toHaveBeenCalledTimes(polls);
      }

      stopped = true;
      await jest.advanceTimersByTimeAsync(1);
      await done;
      expect(getItems).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('is tried again before updated items are delivered', async () => {
    const delivered: string[] = [];
    const cursors: unknown[] = [];
    let polls = 0;

    await pollUpdatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      updatedDateField: 'updated',
      getItems: async (cursor) => {
        cursors.push(cursor?.sinceMs);

        if (++polls <= 2) {
          throw failure;
        }

        return [
          { id: 'a', created: 0, updated: new Date(1000).toISOString() },
          { id: 'b', created: 0, updated: new Date(polls > 3 ? 3000 : 2000).toISOString() },
        ];
      },
      update: (item) => {
        delivered.push(item.id);
      },
      should_stop: () => polls > 4,
    });

    expect(delivered).toEqual(['b']);
    // each try is a first poll, which has no cursor
    expect(cursors.slice(0, 4)).toEqual([undefined, undefined, undefined, 2000]);
  });

  it('is not tried again once the trigger is stopped', async () => {
    let polls = 0;
    let stopped = false;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () => {
        ++polls;
        stopped = true;
        throw failure;
      },
      update: jest.fn(),
      should_stop: () => stopped,
    });

    expect(polls).toBe(1);
  });

  it('ends when the trigger is stopped during the wait', async () => {
    let polls = 0;
    let checks = 0;

    await pollCreatedItemsForTrigger<ITestItem>({
      trigger_name: 'test',
      uniqueField: 'id',
      getItems: async () => {
        ++polls;
        throw failure;
      },
      update: jest.fn(),
      // the first check follows the failure, the second one the wait
      should_stop: () => ++checks > 1,
    });

    expect(polls).toBe(1);
  });
});

describe('the request for a single poll', () => {
  const requestOf = (poll: unknown) =>
    runWithTriggerCheckpoint({ get: () => undefined, set: () => undefined, poll } as any, () =>
      getTriggerPoll()
    );

  it('is absent without a checkpoint and when the host keeps polling', () => {
    expect(getTriggerPoll()).toBeUndefined();
    expect(requestOf(undefined)).toBeUndefined();
    expect(requestOf(null)).toBeUndefined();
  });

  it('takes the start as a date, a string or a number', () => {
    const at = Date.parse('2026-12-23T10:00:00Z');

    expect(requestOf({ max_events: 5 })).toEqual({ maxEvents: 5 });
    expect(requestOf({ max_events: 5, since: null })).toEqual({ maxEvents: 5 });
    expect(requestOf({ max_events: 5, since: new Date(at) })).toEqual({
      maxEvents: 5,
      sinceMs: at,
    });
    expect(requestOf({ max_events: 5, since: at })).toEqual({ maxEvents: 5, sinceMs: at });
    expect(requestOf({ max_events: 5, since: '2026-12-23T11:00:00+01:00' })).toEqual({
      maxEvents: 5,
      sinceMs: at,
    });
  });

  it.each([undefined, 0, -1, 1.5, NaN, '10'])('is refused with max_events %p', (max_events) => {
    expect(() => requestOf({ max_events })).toThrow(
      'A single poll needs a positive number of events'
    );
  });

  it.each(['', 'yesterday', {}, true])('is refused with the start %p', (since) => {
    expect(() => requestOf({ max_events: 1, since })).toThrow('is not a time');
  });

  it('reads a stored time as a string, a date or a number, and nothing else', () => {
    expect(toEpochMs('1970-01-01T00:00:01.000Z')).toBe(1000);
    expect(toEpochMs(new Date(1000))).toBe(1000);
    expect(toEpochMs(1000)).toBe(1000);
    // a date that was made in another context is a date too
    expect(toEpochMs(runInNewContext('new Date(1000)'))).toBe(1000);
    // the host states its times with microseconds and an offset
    expect(toEpochMs('2026-12-23T13:00:00.123456+01:00')).toBe(
      Date.parse('2026-12-23T12:00:00.123Z')
    );

    for (const value of [undefined, null, '', 'x', {}, [], true, new Date(NaN)]) {
      expect(toEpochMs(value)).toBeNaN();
    }
  });
});

describe('single polls of created items', () => {
  const HOUR = 60 * 60 * 1000;
  const NOW = Date.parse('2026-12-23T12:00:00.500Z');
  let now = NOW;

  /** An item created `minutes` before the noon of the test's day. */
  const itemAt = (id: string, minutes: number) => ({
    id,
    created: 0,
    created_at: new Date(NOW - 500 - minutes * 60_000).toISOString(),
  });
  const ids = (events: any[]) => events.map(({ id }) => id);

  beforeEach(() => {
    now = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Runs one poll over `items`; `opts` are further options of the helper. */
  const poll = (
    host: PollHost,
    items: any[] | (() => any[] | Promise<any[]>),
    request?: { max_events?: number; since?: any },
    opts: Record<string, any> = {}
  ) =>
    host.poll(
      (update, should_stop) =>
        pollCreatedItemsForTrigger<any>({
          trigger_name: 'test',
          uniqueField: 'id',
          getItems: async () => (typeof items === 'function' ? items() : items),
          update,
          should_stop,
          ...opts,
        }),
      request
    );

  it('delivers nothing in the first poll and only what is new in the second', async () => {
    const host = new PollHost();
    const getItems = jest.fn(() => [itemAt('b', 1), itemAt('a', 2)]);

    const first = await poll(host, getItems);
    expect(first).toEqual({ events: [], emitted: [], more: false, stores: 1 });
    expect(getItems).toHaveBeenCalledTimes(1);
    expect(host.position).toEqual({
      version: 1,
      delivered: ['b', 'a'],
      lastPollTime: '2026-12-23T12:00:00.500Z',
      since: '2026-12-23T12:00:00.500Z',
    });

    now += 10 * 60_000;
    // newest first, as a "latest N" API returns
    const second = await poll(host, [
      itemAt('d', -2),
      itemAt('c', -1),
      itemAt('b', 1),
      itemAt('a', 2),
    ]);
    expect(ids(second.events)).toEqual(['c', 'd']);
    expect(second).toMatchObject({ more: false, stores: 1 });
    expect(host.position).toMatchObject({
      delivered: ['b', 'a', 'c', 'd'],
      lastPollTime: '2026-12-23T12:10:00.500Z',
      since: '2026-12-23T12:00:00.500Z',
    });

    const third = await poll(host, [
      itemAt('d', -2),
      itemAt('c', -1),
      itemAt('b', 1),
      itemAt('a', 2),
    ]);
    expect(third).toMatchObject({ events: [], more: false, stores: 1 });
  });

  it('delivers an item that is listed twice once', async () => {
    const host = new PollHost();

    await poll(host, []);
    const { events } = await poll(host, [itemAt('a', -1), itemAt('b', -1), itemAt('a', -1)]);

    expect(ids(events).sort()).toEqual(['a', 'b']);
  });

  it('delivers an item without a key once, also after its position was stored', async () => {
    const host = new PollHost();

    await poll(host, []);
    expect((await poll(host, [{ name: 'no key' }])).events).toHaveLength(1);
    expect((await poll(host, [{ name: 'no key' }])).events).toHaveLength(0);
  });

  it('orders by the ordering key, then by the creation time, then by the listing', async () => {
    const items = [
      { ...itemAt('x', 3), rank: 1 },
      { ...itemAt('no-time', 0), created_at: undefined, rank: 2 },
      { ...itemAt('y', 5), rank: 3 },
    ];
    const order = async (opts: Record<string, any>) => {
      const host = new PollHost();
      await poll(host, [], undefined, opts);
      return ids((await poll(host, items, undefined, opts)).events);
    };

    expect(await order({ orderKey: (item: any) => item.rank })).toEqual(['x', 'no-time', 'y']);
    expect(await order({ createdDateField: 'created_at' })).toEqual(['y', 'x', 'no-time']);
    expect(await order({})).toEqual(['y', 'no-time', 'x']);
  });

  it('cuts a poll at max_events and loses and repeats nothing', async () => {
    const host = new PollHost();
    const asked: number[] = [];
    let from = 0;
    const opts = {
      createdDateField: 'created_at',
      updateLastPollTime: (time: Date) => {
        from = time.getTime();
        asked.push(from);
      },
    };
    const items = Array.from({ length: 250 }, (_, i) => itemAt(`i${i}`, -1 - i / 10));
    // as an app that lists only what was created since the last poll
    const listed = () => items.filter(({ created_at }) => Date.parse(created_at) >= from).reverse();

    await poll(host, [], { since: new Date(NOW) }, opts);

    const all: string[] = [];
    const counts: [number, boolean | undefined][] = [];
    for (let i = 0; i < 4; ++i) {
      now += 30 * 60_000;
      const { events, more } = await poll(host, listed, { max_events: 100 }, opts);
      all.push(...ids(events));
      counts.push([events.length, more]);
    }

    expect(counts).toEqual([
      [100, true],
      [100, true],
      [50, false],
      [0, false],
    ]);
    expect(all).toEqual(ids(items));
    // the time moves on only after the poll that delivered the rest
    expect(asked).toEqual([NOW, NOW, NOW, NOW, NOW + 90 * 60_000]);
  });

  it('is complete when it delivers exactly max_events items', async () => {
    const host = new PollHost();

    await poll(host, []);
    const { events, more } = await poll(host, [itemAt('b', -1), itemAt('a', -2)], {
      max_events: 2,
    });

    expect(events).toHaveLength(2);
    expect(more).toBe(false);
  });

  it('stores what was delivered before an error, and goes on after it', async () => {
    const host = new PollHost();
    const failure = new Error('failed');
    const items = ['e', 'd', 'c', 'b', 'a'].map((id) => itemAt(id, -1));

    await poll(host, []);
    const before = host.position.lastPollTime;
    now += HOUR;

    let updates = 0;
    const cut = await host.poll((update, should_stop) =>
      pollCreatedItemsForTrigger<any>({
        trigger_name: 'test',
        uniqueField: 'id',
        getItems: async () => items,
        update: (item) => {
          if (++updates > 3) {
            throw failure;
          }
          return update(item);
        },
        should_stop,
      })
    );

    expect(ids(cut.events)).toEqual(['a', 'b', 'c']);
    expect(cut).toMatchObject({ more: true, stores: 1, error: failure });
    expect(host.position.lastPollTime).toBe(before);

    expect(ids((await poll(host, items)).events)).toEqual(['d', 'e']);
  });

  it('throws an error before the first event and stores no position', async () => {
    const failure = new Error('failed');
    const failing = () => {
      throw failure;
    };
    const host = new PollHost();

    // the first poll
    expect(await poll(host, failing)).toMatchObject({ events: [], stores: 0, error: failure });
    expect(host.position).toBeUndefined();

    await poll(host, []);
    const before = host.position;

    // a later poll, and its first delivery
    expect(await poll(host, failing)).toMatchObject({ events: [], stores: 0, error: failure });
    expect(await poll(host, [itemAt('a', -1)], undefined, { update: failing })).toMatchObject({
      events: [],
      stores: 0,
      error: failure,
    });
    expect(host.position).toBe(before);
  });

  it('ends with its position when the host stops it', async () => {
    const host = new PollHost();

    await poll(host, []);
    let updates = 0;
    const { emitted, more } = await poll(host, [itemAt('b', -1), itemAt('a', -1)], undefined, {
      update: () => {
        ++updates;
      },
      should_stop: () => updates > 0,
    });

    expect(emitted).toEqual([]);
    expect(updates).toBe(1);
    expect(more).toBe(true);
  });

  it('hands the time of the last poll to the trigger before it lists', async () => {
    const host = new PollHost();
    const calls: string[] = [];
    const opts = { updateLastPollTime: (time: Date) => calls.push(time.toISOString()) };
    const list = () => {
      calls.push('list');
      return [];
    };

    // without a start there is no time to hand over
    await poll(host, list, undefined, opts);
    now += 8 * HOUR;
    await poll(host, list, undefined, opts);
    now += HOUR;
    await poll(host, list, undefined, opts);

    expect(calls).toEqual([
      'list',
      '2026-12-23T12:00:00.500Z',
      'list',
      '2026-12-23T20:00:00.500Z',
      'list',
    ]);

    calls.length = 0;
    await poll(new PollHost(), list, { since: new Date(NOW - HOUR) }, opts);
    expect(calls).toEqual(['2026-12-23T11:00:00.500Z', 'list']);
  });

  it('takes the time of a poll before it lists', async () => {
    const host = new PollHost();

    await poll(host, () => {
      now += 5 * 60_000;
      return [];
    });

    expect(host.position.lastPollTime).toBe('2026-12-23T12:00:00.500Z');
  });

  it('reports no unchanged item, however many are listed', async () => {
    const host = new PollHost();
    const items = Array.from({ length: 1200 }, (_, i) => itemAt(`i${i}`, i));

    for (let i = 0; i < 5; ++i) {
      expect(await poll(host, items)).toMatchObject({ events: [], more: false });
    }
  });

  it('keeps the latest 1000 keys of items that are no longer listed', async () => {
    const host = new PollHost();
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => itemAt(`i${from + i}`, 0));

    await poll(host, page(0, 1200));
    await poll(host, page(1100, 100));

    const { delivered } = host.position;
    expect(delivered).toHaveLength(1100);
    expect(delivered[0]).toBe('i100');
    expect(delivered.slice(-100)).toEqual(ids(page(1100, 100)));
  });

  describe('with the time of the start', () => {
    const since = new Date(NOW);
    const created = { createdDateField: 'created_at' };
    const items = [
      { ...itemAt('after', -1) },
      { ...itemAt('same-second', 0) },
      { ...itemAt('just-before', 1) },
      { ...itemAt('none', 0), created_at: undefined },
      { ...itemAt('null', 0), created_at: null },
      { ...itemAt('bad', 0), created_at: 'soon' },
    ];

    it('delivers in the first poll what was created since then', async () => {
      const host = new PollHost();
      now += 5 * 60_000;

      const { events, more } = await poll(host, items, { since }, created);

      // the app states whole seconds, the start has half a second more
      expect(ids(events)).toEqual(['same-second', 'after']);
      expect(more).toBe(false);
      expect(host.position.since).toBe('2026-12-23T12:00:00.500Z');
      expect((await poll(host, items, { since }, created)).events).toEqual([]);
    });

    it('delivers nothing in the first poll without a start or a creation time', async () => {
      expect((await poll(new PollHost(), items, undefined, created)).events).toEqual([]);
      expect((await poll(new PollHost(), items, { since })).events).toEqual([]);
    });

    it('counts a start in the future as now', async () => {
      const host = new PollHost();

      await poll(host, [], { since: new Date(NOW + HOUR) }, created);
      expect(host.position.since).toBe('2026-12-23T12:00:00.500Z');
    });

    it('keeps the start of the first poll', async () => {
      const host = new PollHost();

      await poll(host, [], { since }, created);

      for (let i = 0; i < 2; ++i) {
        now += 3 * HOUR;
        await poll(host, [], { since: new Date(now) }, created);
        expect(host.position.since).toBe('2026-12-23T12:00:00.500Z');
      }

      // created half an hour after that start, and listed only now
      const page = [itemAt('late', -30), itemAt('old', 61)];
      const { events } = await poll(host, page, { since: new Date(now) }, created);
      expect(ids(events)).toEqual(['late']);
    });

    it('cuts the first poll as any other', async () => {
      const host = new PollHost();
      const page = [itemAt('c', -3), itemAt('b', -2), itemAt('a', -1), itemAt('old', 1)];
      now += 10 * 60_000;

      const first = await poll(host, page, { since, max_events: 2 }, created);
      expect(ids(first.events)).toEqual(['a', 'b']);
      expect(first.more).toBe(true);
      // nothing before the start is asked for again, and nothing after it is skipped
      expect(host.position.lastPollTime).toBe('2026-12-23T12:00:00.500Z');

      const second = await poll(host, page, { since, max_events: 2 }, created);
      expect(ids(second.events)).toEqual(['c']);
      expect(second.more).toBe(false);
    });

    it('does not report an old item that is listed later, and does not store it', async () => {
      const host = new PollHost();

      await poll(host, [], { since }, created);
      const page = [itemAt('within-the-hour', 59), itemAt('old', 61)];

      expect(ids((await poll(host, page, undefined, created)).events)).toEqual(['within-the-hour']);
      expect(host.position.delivered).toEqual(['within-the-hour']);
    });
  });

  describe('with a position under another key version', () => {
    it('starts again at the last complete poll', async () => {
      const host = new PollHost();
      const opts = { createdDateField: 'created_at' };

      await poll(host, [itemAt('a', 5)], undefined, { ...opts, keyVersion: 1 });
      now += HOUR;

      const page = [
        { ...itemAt('b', -30), key: 'B' },
        { ...itemAt('a', 5), key: 'A' },
      ];
      const asked: string[] = [];
      const { events } = await poll(host, page, undefined, {
        ...opts,
        uniqueField: 'key',
        keyVersion: 2,
        updateLastPollTime: (time: Date) => asked.push(time.toISOString()),
      });

      expect(ids(events)).toEqual(['b']);
      expect(asked).toEqual(['2026-12-23T12:00:00.500Z']);
      expect(host.position).toEqual({
        version: 1,
        keyVersion: 2,
        delivered: ['A', 'B'],
        lastPollTime: '2026-12-23T13:00:00.500Z',
        since: '2026-12-23T12:00:00.500Z',
      });
    });
  });

  it.each([
    ['another version', { version: 2 }],
    ['no version', { version: undefined }],
    ['no keys', { delivered: undefined }],
    ['keys that are not a list', { delivered: 'a' }],
    ['no time of the last poll', { lastPollTime: undefined }],
    ['a time of the last poll that is none', { lastPollTime: 'x' }],
    ['no start', { since: undefined }],
  ])('refuses a position with %s', async (_, change) => {
    const host = new PollHost();
    await poll(host, []);
    host.position = { ...host.position, ...change };
    const getItems = jest.fn(() => []);

    const { error, stores } = await poll(host, getItems);

    expect(error).toEqual(new Error('The stored position of trigger test is not readable'));
    expect(stores).toBe(0);
    expect(getItems).not.toHaveBeenCalled();
  });

  it('reads a position whose times came back as dates', async () => {
    const host = new PollHost();
    await poll(host, [itemAt('a', 1)]);
    const { lastPollTime, since } = host.position;
    host.read = (position) => ({
      ...position,
      lastPollTime: new Date(lastPollTime),
      since: new Date(since),
    });

    expect(ids((await poll(host, [itemAt('b', -1), itemAt('a', 1)])).events)).toEqual(['b']);
  });

  it('throws when the position cannot be read or stored', async () => {
    const failure = new Error('storage');
    const host = new PollHost();
    await poll(host, []);

    host.store = () => {
      throw failure;
    };
    expect(await poll(host, [itemAt('a', -1)])).toMatchObject({ events: [], error: failure });

    host.read = () => {
      throw failure;
    };
    expect(await poll(host, [itemAt('a', -1)])).toMatchObject({ emitted: [], error: failure });
  });

  it('leaves the position of a trigger that keeps polling as it was', async () => {
    const checkpoint = makeCheckpoint();
    let polls = 0;

    await runWithTriggerCheckpoint(checkpoint, () =>
      pollCreatedItemsForTrigger<any>({
        trigger_name: 'test',
        uniqueField: 'id',
        createdDateField: 'created_at',
        keyVersion: 3,
        getItems: async () => (++polls > 1 ? [itemAt('b', -1), itemAt('a', 1)] : [itemAt('a', 1)]),
        update: () => undefined,
        should_stop: () => polls > 2,
      })
    );

    expect(JSON.stringify(checkpoint.saved)).toBe(
      JSON.stringify([
        { version: 1, keyVersion: 3, delivered: ['a'] },
        { version: 1, keyVersion: 3, delivered: ['a', 'b'] },
      ])
    );
  });
});

describe('single polls of updated items', () => {
  const NOW = Date.parse('2026-12-23T12:00:00.000Z');
  let now = NOW;

  const edited = (id: string, seconds: number) => ({
    id,
    updated: new Date(NOW + seconds * 1000).toISOString(),
  });
  const ids = (events: any[]) => events.map(({ id }) => id);

  beforeEach(() => {
    now = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const poll = (
    host: PollHost,
    getItems: any[] | ((cursor?: any) => any[]),
    request?: { max_events?: number; since?: any },
    opts: Record<string, any> = {}
  ) =>
    host.poll(
      (update, should_stop) =>
        pollUpdatedItemsForTrigger<any>({
          trigger_name: 'test',
          uniqueField: 'id',
          updatedDateField: 'updated',
          getItems: async (cursor) =>
            typeof getItems === 'function' ? getItems(cursor) : getItems,
          update,
          should_stop,
          ...opts,
        }),
      request
    );

  it('delivers nothing in the first poll and only later edits after it', async () => {
    const host = new PollHost();
    const cursors: any[] = [];
    const list = (items: any[]) => (cursor?: any) => {
      cursors.push(cursor);
      return items;
    };

    expect(await poll(host, list([edited('a', -20), edited('b', -10)]))).toMatchObject({
      events: [],
      more: false,
      stores: 1,
    });
    expect(host.position).toEqual({
      version: 1,
      edits: [
        ['a', NOW - 20_000],
        ['b', NOW - 10_000],
      ],
      lastPollTime: '2026-12-23T12:00:00.000Z',
    });

    now += 60_000;
    const second = await poll(host, list([edited('a', 30), edited('b', -10), edited('c', 20)]));
    expect(ids(second.events)).toEqual(['c', 'a']);
    expect(second).toMatchObject({ more: false, stores: 1 });
    expect(cursors).toEqual([undefined, { sinceMs: NOW - 10_000, lastId: 'b' }]);
    expect(host.position.lastPollTime).toBe('2026-12-23T12:01:00.000Z');

    expect((await poll(host, [edited('a', 30), edited('c', 20)])).events).toEqual([]);
  });

  it('delivers in the first poll what was edited since the start', async () => {
    const host = new PollHost();
    const items = [edited('before', -1), edited('same', 0), edited('after', 1), { id: 'none' }];

    const { events } = await poll(host, items, { since: new Date(NOW + 700) });

    expect(ids(events)).toEqual(['same', 'after']);
    expect((await poll(host, items)).events).toEqual([]);
  });

  it('cuts a poll at max_events and goes on after it', async () => {
    const host = new PollHost();
    const items = Array.from({ length: 5 }, (_, i) => edited(`i${i}`, 10 + i));
    // as an app that lists only what was edited since the cursor
    const listed = (cursor?: any) =>
      items.filter(({ updated }) => !cursor || Date.parse(updated) >= cursor.sinceMs);

    await poll(host, [edited('z', 0)]);
    now += 60_000;

    const first = await poll(host, listed, { max_events: 2 });
    expect([ids(first.events), first.more]).toEqual([['i0', 'i1'], true]);
    expect(host.position.lastPollTime).toBe('2026-12-23T12:00:00.000Z');

    const second = await poll(host, listed, { max_events: 3 });
    expect([ids(second.events), second.more]).toEqual([['i2', 'i3', 'i4'], false]);
    expect(host.position.lastPollTime).toBe('2026-12-23T12:01:00.000Z');
  });

  it('stores what was delivered before an error', async () => {
    const host = new PollHost();
    const failure = new Error('failed');
    const items = [edited('a', 1), edited('b', 2)];

    await poll(host, []);
    const emitted: string[] = [];
    const cut = await poll(host, items, undefined, {
      update: (item: any) => {
        if (emitted.length) {
          throw failure;
        }
        emitted.push(item.id);
      },
    });

    expect(emitted).toEqual(['a']);
    expect(cut).toMatchObject({ more: true, stores: 1, error: failure });
    expect(ids((await poll(host, items)).events)).toEqual(['b']);
  });

  it('throws an error before the first event and stores no position', async () => {
    const failure = new Error('failed');
    const host = new PollHost();

    const result = await poll(host, () => {
      throw failure;
    });

    expect(result).toMatchObject({ stores: 0, error: failure });
    expect(host.position).toBeUndefined();
  });

  it('reports no unchanged item, however many are listed', async () => {
    const host = new PollHost();
    const items = Array.from({ length: 1200 }, (_, i) => edited(`i${i}`, -i));

    for (let i = 0; i < 5; ++i) {
      expect(await poll(host, items)).toMatchObject({ events: [], more: false });
    }
  });

  it('delivers an item without an edit time once, and again when it has one', async () => {
    const host = new PollHost();

    await poll(host, []);
    expect(ids((await poll(host, [{ id: 'a' }])).events)).toEqual(['a']);
    expect(host.position.edits).toEqual([['a', 0]]);
    expect((await poll(host, [{ id: 'a' }])).events).toEqual([]);
    expect(ids((await poll(host, [edited('a', 1)])).events)).toEqual(['a']);
    expect((await poll(host, [{ id: 'a' }])).events).toEqual([]);
  });

  it('delivers an item without a key once, and again when it was edited', async () => {
    const host = new PollHost();
    const item = (seconds: number) => ({ name: 'no key', updated: edited('', seconds).updated });
    const cursors: any[] = [];
    const listed = (seconds: number) => (cursor?: any) => {
      cursors.push(cursor);
      return [item(seconds)];
    };

    // what is there in the first poll is old
    expect((await poll(host, listed(-5))).events).toEqual([]);
    expect((await poll(host, listed(-5))).events).toEqual([]);
    expect((await poll(host, listed(5))).events).toEqual([item(5)]);
    expect(host.position.edits).toEqual([[null, NOW + 5000]]);
    expect((await poll(host, listed(5))).events).toEqual([]);
    // the cursor has the time only
    expect(cursors.map((cursor) => [cursor?.sinceMs, cursor?.lastId])).toEqual([
      [undefined, undefined],
      [NOW - 5000, undefined],
      [NOW - 5000, undefined],
      [NOW + 5000, undefined],
    ]);
  });

  it('starts again at the last complete poll when the key version changes', async () => {
    const host = new PollHost();

    await poll(host, [edited('a', -5)], undefined, { keyVersion: 1 });
    now += 60_000;
    const { events } = await poll(host, [edited('A', -5), edited('B', 5)], undefined, {
      keyVersion: 2,
    });

    expect(ids(events)).toEqual(['B']);
    expect(host.position.keyVersion).toBe(2);
  });

  it('keeps the newest evicted edit of a retained window', async () => {
    const host = new PollHost();
    const opts = { retainWindowMs: 3600_000, maxRetainedItems: 1000 };
    const cursors: any[] = [];
    const items = Array.from({ length: 1500 }, (_, i) => edited(`i${i}`, i / 10));

    await poll(host, items, undefined, opts);
    await poll(host, [], undefined, opts);
    await poll(
      host,
      (cursor) => {
        cursors.push(cursor);
        return [];
      },
      undefined,
      opts
    );

    expect(host.position.edits).toHaveLength(1000);
    expect(cursors[0].evictedCursor).toEqual({ sinceMs: NOW + 49_900, lastId: 'i499' });
  });

  it.each([
    ['another version', { version: 2 }],
    ['no edits', { edits: undefined }],
    ['an edit without a time', { edits: [['a']] }],
    ['an edit whose time is none', { edits: [['a', null]] }],
    ['an evicted edit that is none', { evicted: 'a' }],
    ['no time of the last poll', { lastPollTime: undefined }],
  ])('refuses a position with %s', async (_, change) => {
    const host = new PollHost();
    await poll(host, []);
    host.position = { ...host.position, ...change };

    expect((await poll(host, [])).error).toEqual(
      new Error('The stored position of trigger test is not readable')
    );
  });
});
