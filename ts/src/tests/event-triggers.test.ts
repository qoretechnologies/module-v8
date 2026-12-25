import { createPollReporter, withRequestStatus } from '../global/helpers/poll-report';
import {
  pollCreatedItemsForTrigger,
  pollUpdatedItemsForTrigger,
} from '../global/helpers/event-triggers';
import { withCheckpointSupport } from '../ActionsCatalogue';
import {
  getTriggerCheckpoint,
  ITriggerCheckpoint,
  runWithTriggerCheckpoint,
} from '../global/helpers/trigger-checkpoint';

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
    expect(checkpoint.saved).toEqual([{ version: 1, keyVersion: 2, edits: [['a', 2000]] }]);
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
        maxSavedSize = Math.max(maxSavedSize, Array.isArray(state?.edits) ? state.edits.length : 0);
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
    expect(checkpoint.state).toEqual({ version: 1, edits: [['a', 1000]] });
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
    const newItem = opts.newItem ?? { id: 'n1', created: 40, updated: new Date(4000).toISOString() };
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
      expect(checkpoint.saved[0]).toEqual({ version: 1, keyVersion: 2, delivered: ['o3', 'o2', 'o1'] });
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
        expect.objectContaining({ version: 1, keyVersion: 2, edits: expect.arrayContaining([['o1', 1000]]) })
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

  it.each(['created', 'updated'])('reports changes and recovery for %s items', async (kind) => {
    const { createServer } = await import('node:http');
    const { QorusRequest } = await import('@qoretechnologies/ts-toolkit');
    const replies = [401, 401, 503, 200, 200, 0, 0, 200, 401];
    const attempts = replies.length;
    let polls = 0;
    const server = createServer((req, res) => {
      const status = replies.shift();
      if (!status) {
        req.socket.destroy();
        return;
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status, desc: 'private upstream detail', err: 'request failed' }));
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
