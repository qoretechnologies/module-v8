import { createHash } from 'crypto';
import { createPollReporter } from './poll-report';
import { get } from 'lodash';
import { Debugger } from '../../utils/Debugger';
import {
  DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
  DEFAULT_TRIGGER_POLLING_INTERVAL,
  DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX,
} from '../constants';
import {
  getTriggerPoll,
  ITriggerPoll,
  loadPollPosition,
  loadTriggerCheckpoint,
  saveTriggerCheckpoint,
  storePollPosition,
  toEpochMs,
} from './trigger-checkpoint';

/**
 * Waits for a specified amount of time or until a stopping condition is met, whichever comes first.
 *
 * @param ms - The number of milliseconds to wait before resolving the promise.
 * @param shouldStop - A function that returns a boolean indicating whether the waiting should be stopped.
 * @returns A promise that resolves when either the specified time has passed or the stopping condition is met.
 */
export const delayOrCancel = (ms: number, shouldStop: () => boolean): Promise<void> =>
  Promise.race([
    new Promise<void>((resolve) => {
      const timeoutId = setTimeout(() => {
        clearInterval(checkIntervalId);
        resolve();
      }, ms);
      const checkIntervalId = setInterval(() => {
        if (shouldStop()) {
          clearTimeout(timeoutId);
          clearInterval(checkIntervalId);
          resolve();
        }
      }, 50);
    }),
  ]);

/** The checkpoint envelope stored by {@link pollCreatedItemsForTrigger}. */
interface ICreatedItemsCheckpoint {
  version: 1;
  /** the trigger's `keyVersion` when the checkpoint was stored, if it states one */
  keyVersion?: number;
  /** the start of the trigger, for one that filters by the creation time: what was created before it stays old */
  since?: string;
  /** the unique values of the items already delivered; long ones as a hash, see {@link keptKeyOf} */
  delivered: (string | number)[];
  /** the trigger's `listVersion` when the checkpoint was stored, if it states one */
  listVersion?: number;
  /** present when the last list was full: items that nobody knows can follow it */
  full?: true;
  /** when the last complete poll began, for a trigger that takes it with `updateLastPollTime` */
  lastPollTime?: string;
}

/** The unique value of an item and its edit time. */
type TEdit = [string | number, number];

/** The checkpoint envelope stored by {@link pollUpdatedItemsForTrigger}. */
interface IUpdatedItemsCheckpoint {
  version: 1;
  /** the trigger's `keyVersion` when the checkpoint was stored, if it states one */
  keyVersion?: number;
  /** the last delivered edit time of each unique value, as short texts; see {@link editToText} */
  seen?: string[];
  /** the same as pairs, as it was stored before and as single polls store it */
  edits?: TEdit[];
  /** newest evicted `(id, time)` when the edits hit `maxRetainedItems`, so overlap sweeps skip evicted rows */
  evicted?: TEdit;
  /** present when the last list was full, as for created items */
  full?: true;
}

/** The parts of a position that only a single poll stores. */
interface ISinglePollTimes {
  /**
   * When the last complete poll began. A poll that did not deliver everything leaves it as it was, since the rest
   * may be listed only when the next poll asks from the same time again.
   */
  lastPollTime: string;
}

/** The position that a single poll of {@link pollCreatedItemsForTrigger} stores. */
interface ICreatedItemsPosition extends ICreatedItemsCheckpoint, ISinglePollTimes {
  lastPollTime: string;
  /** the start of the trigger: what was created before it is old, whenever it is listed */
  since: string;
}

/** The position that a single poll of {@link pollUpdatedItemsForTrigger} stores. */
interface IUpdatedItemsPosition extends IUpdatedItemsCheckpoint, ISinglePollTimes {
  edits: TEdit[];
}

const isCreatedItemsPosition = (value: any): value is ICreatedItemsPosition =>
  value.version === 1 &&
  Array.isArray(value.delivered) &&
  Number.isFinite(toEpochMs(value.lastPollTime)) &&
  Number.isFinite(toEpochMs(value.since));

/** Whether a stored value is an item's key with its edit time. */
const isEdit = (value: any): value is TEdit =>
  Array.isArray(value) && value.length === 2 && Number.isFinite(value[1]);

const isUpdatedItemsPosition = (value: any): value is IUpdatedItemsPosition =>
  value.version === 1 &&
  Array.isArray(value.edits) &&
  value.edits.every(isEdit) &&
  (value.evicted === undefined || value.evicted === null || isEdit(value.evicted)) &&
  Number.isFinite(toEpochMs(value.lastPollTime));

/**
 * How long before the start of a trigger an item may have been created without counting as old in every poll.
 *
 * The start is the host's time and the creation time is the app's, so this leaves room for clocks that differ.
 */
const SINGLE_POLL_SINCE_TOLERANCE_MS = 60 * 60 * 1000;

/** Whether a time is not before the start of a trigger, in whole seconds, as many apps state their times. */
const isSince = (timeMs: number, sinceMs: number): boolean =>
  Math.floor(timeMs / 1000) >= Math.floor(sinceMs / 1000);

/**
 * Delivers the new items of a single poll in order, up to its limit.
 *
 * @param items - the listed items in the order of delivery.
 * @param isNew - whether an item is still to be delivered; asked directly before each delivery.
 * @param deliver - delivers one item and records it as delivered.
 * @returns whether something new was left, and the error that ended the poll. An error before the first delivery is
 * thrown, since there is nothing for the host to store.
 */
export const deliverSinglePoll = async <ItemType>(
  items: ItemType[],
  poll: ITriggerPoll,
  should_stop: () => boolean,
  isNew: (item: ItemType) => boolean,
  deliver: (item: ItemType) => Promise<void>
): Promise<{ more: boolean; failure?: { error: unknown } }> => {
  let count = 0;

  for (const item of items) {
    if (!isNew(item)) {
      continue;
    }

    if (count >= poll.maxEvents || should_stop()) {
      return { more: true };
    }

    try {
      await deliver(item);
    } catch (error) {
      if (!count) {
        throw error;
      }

      return { more: true, failure: { error } };
    }

    ++count;
  }

  return { more: false };
};

/**
 * Establishes the initial position of a trigger that keeps polling, and tries again after the usual interval if that
 * fails: without a position every item that is already there would be delivered as new.
 *
 * An item that is created while the attempts fail is part of the position that the first successful attempt takes,
 * so it is not delivered: it cannot be told apart from the items that were there before the trigger started.
 *
 * @returns `false` if the trigger was stopped before it had a position.
 */
export const establishPosition = async (
  poll: ReturnType<typeof createPollReporter>,
  should_stop: () => boolean,
  establish: () => Promise<void>
): Promise<boolean> => {
  for (;;) {
    try {
      await establish();
      return true;
    } catch (error) {
      poll.failed(error);
    }

    if (should_stop()) {
      return false;
    }

    await delayOrCancel(DEFAULT_TRIGGER_POLLING_INTERVAL, should_stop);

    if (should_stop()) {
      return false;
    }
  }
};

/**
 * Orders a page of items oldest-first.
 *
 * Without an `orderKey` the page is simply reversed, which is the long-standing behavior and assumes the
 * upstream API returns items newest-first. That assumption cannot be verified here, so a trigger whose
 * feed carries a usable ordering key should supply one and get an actual guarantee instead.
 */
const orderOldestFirst = <ItemType extends Record<string, any>>(
  items: ItemType[],
  orderKey?: (item: ItemType) => number | string
): ItemType[] => {
  if (!orderKey) {
    return [...items].reverse();
  }

  return [...items].sort((left, right) => {
    const a = orderKey(left);
    const b = orderKey(right);

    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  });
};

/**
 * Returns the value that identifies an item. A missing key is `null`, which comes back from the host's storage as it
 * was stored; `undefined` does not, and the item would be new in every poll.
 *
 * @param uniqueField - the field, or the path of a field in a nested object, such as `channel.id`.
 */
const uniqueKeyOf = <ItemType extends Record<string, any>>(
  item: ItemType,
  uniqueField: keyof ItemType
): string | number => (get(item, uniqueField) ?? null) as string | number;

/** The longest key that is kept as it is, so that the numbers and UUIDs of a position stay readable. */
const MAX_KEPT_KEY_LENGTH = 40;

/**
 * Returns a key in the form in which it is kept and stored: a longer one, or one whose characters take several bytes,
 * as a short hash.
 *
 * The host stores a position of up to 64 KB, which 1,000 keys of 65 characters exceed, and the IDs of some apps have
 * 150. A kept key stays as it is, so a position that was stored with whole keys is read the same way.
 */
const keptKeyOf = (key: string | number): string | number =>
  typeof key === 'string' && (key.length > MAX_KEPT_KEY_LENGTH || /[^ -~]/.test(key))
    ? `#${createHash('sha256').update(key).digest('base64').slice(0, 24)}`
    : key;

/**
 * Writes an edit as a short text: the time, the type of the key (`#` for a number, a space for a text, and nothing
 * without a key), and the key.
 *
 * The host needs about 140 bytes for a pair with a number, so that not even 500 of them fit into a position. As texts,
 * 1,000 edits with the longest kept keys do.
 */
const editToText = ([key, time]: TEdit): string =>
  key === null ? `${time}` : `${time}${typeof key === 'number' ? '#' : ' '}${key}`;

/** Reads what {@link editToText} has written; nothing for another text. */
const editFromText = (text: unknown): TEdit | undefined => {
  const [, time, type, key] = /^(NaN|-?\d+)(?:([# ])(.*))?$/.exec(String(text)) ?? [];

  if (time === undefined) {
    return undefined;
  }

  return [(type === '#' ? Number(key) : (key ?? null)) as string | number, Number(time)];
};

/** Reads the edits of a stored checkpoint, also of one with pairs; nothing if it has none, or one is not readable. */
const editsOf = ({ seen, edits }: IUpdatedItemsCheckpoint): TEdit[] | undefined => {
  if (!Array.isArray(seen)) {
    return Array.isArray(edits)
      ? edits.map(([key, time]): TEdit => [keptKeyOf(key), Number.isFinite(time) ? time : NaN])
      : undefined;
  }

  const read = seen.map(editFromText);
  return read.includes(undefined) ? undefined : (read as TEdit[]);
};

/** The kept key of an item with a short hash of its content, for a trigger that states `contentOf`. */
const contentKeyOf = (key: string | number, content: unknown): string =>
  `${key} ${createHash('sha256').update(JSON.stringify(content)).digest('base64url').slice(0, 16)}`;

/** Drops the key with the content that an item had when it was delivered before. */
const dropEarlierContent = (delivered: Set<string | number>, contentKey: string): void => {
  // the hash has no space, but an ID can have one
  const idOf = (key: string) => key.slice(0, key.lastIndexOf(' '));
  const id = idOf(contentKey);

  for (const known of delivered) {
    if (idOf(String(known)) === id) {
      delivered.delete(known);
    }
  }
};

/**
 * The most characters that the edits of a position take: the host stores 64 KB, and each text takes it a few bytes more.
 * Only a trigger that keeps more than 1,000 edits can exceed it.
 */
const MAX_STORED_EDITS_SIZE = 60_000;
const STORED_TEXT_OVERHEAD = 4;

/**
 * Drops the least recently added entries once the delivered set outgrows its bound.
 *
 * The entries of items that are still listed are never dropped: such an item would be delivered again.
 */
const pruneDelivered = (
  delivered: Set<string | number>,
  listed: Set<string | number>
): Set<string | number> => {
  let excess = delivered.size - DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX;

  if (excess <= 0) {
    return delivered;
  }

  // JavaScript sets keep insertion order, so the leading entries are the least recently added
  return new Set(Array.from(delivered).filter((key) => listed.has(key) || excess-- <= 0));
};

/**
 * Returns the items at the end of a list that are not new, but did not fit into the last list.
 *
 * When a listed item is deleted, the first item that did not fit moves up to the end of the list. It cannot be told
 * from a new item by its key, only by its place: a new item is listed before items that were delivered, if the newest
 * items are listed first. If nothing in the list was delivered, everything in it counts as new.
 */
const movedUpItems = <ItemType>(
  items: ItemType[],
  isDelivered: (item: ItemType) => boolean
): ItemType[] => {
  const last = items.map(isDelivered).lastIndexOf(true);

  return last < 0 ? [] : items.slice(last + 1);
};

/**
 * Whether a restored checkpoint was stored under the unique key the trigger now uses.
 *
 * A checkpoint holds the unique values of the items already delivered. When a trigger changes the field it
 * takes those values from (say from a meeting's number to the UUID of its instance), nothing the feed now
 * returns matches the stored values, and resuming from them would report every current item as new. A
 * trigger states its key with `keyVersion`; a checkpoint stored under a different one, or under none, is
 * discarded in favor of a fresh baseline, exactly as on a first start.
 */
const checkpointKeyMatches = (
  restored: { keyVersion?: number },
  keyVersion: number | undefined
): boolean => restored.keyVersion === keyVersion;

/** The `keyVersion` part of a checkpoint envelope: present only when the trigger states one. */
const keyVersionOf = (keyVersion: number | undefined): { keyVersion?: number } =>
  keyVersion === undefined ? {} : { keyVersion };

/** Why a stored checkpoint is not resumed from, for the log. */
const describeDiscardedCheckpoint = (
  trigger_name: string,
  recognized: boolean,
  restored: { keyVersion?: number },
  keyVersion: number | undefined
): string =>
  recognized
    ? `Not resuming trigger ${trigger_name} from its stored checkpoint: it was stored under unique key version ${restored.keyVersion ?? 'none'} and the trigger now uses ${keyVersion ?? 'none'}; taking a fresh baseline`
    : `Not resuming trigger ${trigger_name} from its stored checkpoint: the stored state is not recognized; taking a fresh baseline`;

/**
 * Returns the items that a checkpoint knows under the keys that they had before.
 *
 * @param trigger_name - the name of the trigger, for the log.
 * @param items - the listed items.
 * @param delivered - the keys of the checkpoint.
 * @param previousKeysOf - see {@link pollCreatedItemsForTrigger}.
 *
 * @returns the known items, or nothing if the earlier keys cannot be read or if none of them is known: it cannot be told
 * then which of the items are new.
 */
const knownByPreviousKeys = async <ItemType>(
  trigger_name: string,
  items: ItemType[],
  delivered: (string | number)[],
  previousKeysOf: (items: ItemType[]) => Promise<(string | number | undefined)[]>
): Promise<ItemType[] | undefined> => {
  if (!delivered.length || !items.length) {
    return [];
  }

  const stored = new Set(delivered.map(keptKeyOf));

  try {
    const keys = (await previousKeysOf(items)).map((key) =>
      key === undefined ? undefined : keptKeyOf(key)
    );
    const known = items.filter((_item, i) => keys[i] !== undefined && stored.has(keys[i]));

    if (known.length) {
      return known;
    }

    Debugger.log(`Trigger ${trigger_name}: none of the listed items is known by its earlier key`);
  } catch (error) {
    Debugger.log(
      `Trigger ${trigger_name}: the earlier keys of the listed items cannot be read: ${error instanceof Error ? error.message : error}`
    );
  }

  return undefined;
};

/** The options of {@link pollCreatedItemsForTrigger}. */
interface IPollCreatedItemsOptions<ItemType extends Record<string, any>> {
  trigger_name: string;
  uniqueField: keyof ItemType;
  getItems: () => Promise<ItemType[]>;
  contentOf?: (item: ItemType) => unknown;
  orderKey?: (item: ItemType) => number | string;
  createdDateField?: keyof ItemType;
  /** Exclude items older than the initial position even when they become visible later.
   * This assumes synchronized clocks. A grace period would report recently unarchived or newly visible items.
   */
  createdSeconds?: (item: ItemType) => number;
  keyVersion?: number;
  previousKeysOf?: (items: ItemType[]) => Promise<(string | number | undefined)[]>;
  listLimit?: number;
  listVersion?: number;
  previousListLimit?: number;
  updateLastPollTime?: (lastPoll: Date) => void;
  update: (data: ItemType) => void | Promise<void>;
  should_stop: () => boolean;
}

/** Runs {@link pollCreatedItemsForTrigger} for one poll; see "Single polls" there. */
const pollCreatedItemsOnce = async <ItemType extends Record<string, any>>(
  opts: IPollCreatedItemsOptions<ItemType>,
  poll: ITriggerPoll
): Promise<void> => {
  const { trigger_name, getItems, update, should_stop, uniqueField, orderKey, keyVersion } = opts;
  const { createdDateField, updateLastPollTime } = opts;

  // taken before the first request, so that the next poll lists what is created while this one runs
  const startedMs = Date.now();
  const stored = loadPollPosition(trigger_name, isCreatedItemsPosition);
  const resumed = stored && checkpointKeyMatches(stored, keyVersion) ? stored : undefined;
  // keys of another version match nothing: this is a first poll again, which starts where the last complete one began
  const givenSinceMs = stored ? toEpochMs(stored.lastPollTime) : poll.sinceMs;
  const sinceMs = resumed
    ? toEpochMs(resumed.since)
    : Math.min(givenSinceMs ?? startedMs, startedMs);
  const lastPollMs = resumed ? toEpochMs(resumed.lastPollTime) : sinceMs;

  if (updateLastPollTime && givenSinceMs !== undefined) {
    updateLastPollTime(new Date(lastPollMs));
  }

  const keyOf = (item: ItemType) => keptKeyOf(uniqueKeyOf(item, uniqueField));
  const createdMs = (item: ItemType): number =>
    opts.createdSeconds
      ? opts.createdSeconds(item) * 1000
      : createdDateField
        ? toEpochMs(get(item, createdDateField))
        : NaN;

  // an old item can enter the listed period at any time; these are not stored, which keeps the position small
  const items = (await getItems()).filter((item) =>
    opts.createdSeconds
      ? isSince(createdMs(item), sinceMs)
      : !(createdMs(item) < sinceMs - SINGLE_POLL_SINCE_TOLERANCE_MS)
  );
  const delivered = new Set<string | number>(resumed?.delivered.map(keptKeyOf));

  if (!resumed) {
    for (const item of items) {
      if (givenSinceMs === undefined || !isSince(createdMs(item), sinceMs)) {
        delivered.add(keyOf(item));
      }
    }
  }

  const ordered = orderOldestFirst(items);
  const order =
    orderKey ??
    (createdDateField &&
      ((item: ItemType) => {
        const time = createdMs(item);
        return Number.isNaN(time) ? Infinity : time;
      }));

  const { more, failure } = await deliverSinglePoll(
    order ? orderOldestFirst(ordered, order) : ordered,
    poll,
    should_stop,
    (item) => !delivered.has(keyOf(item)),
    async (item) => {
      await update(item);
      delivered.add(keyOf(item));
    }
  );

  // the key of an item that is still listed is never dropped: the item would be delivered again
  const listed = new Set(items.map(keyOf));
  const keys = Array.from(delivered);
  const position: ICreatedItemsPosition = {
    version: 1,
    ...keyVersionOf(keyVersion),
    delivered: [
      ...keys.filter((key) => !listed.has(key)).slice(-DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX),
      ...keys.filter((key) => listed.has(key)),
    ],
    lastPollTime: new Date(more ? lastPollMs : startedMs).toISOString(),
    since: new Date(sinceMs).toISOString(),
  };

  await storePollPosition(position, more);

  if (failure) {
    throw failure.error;
  }
};

/**
 * Polls for newly created items and triggers an update function for each new item.
 *
 * ### Delivery guarantees
 *
 * - Items are delivered oldest-first (see `orderKey`), and `update` is awaited, so a trigger that does
 *   asynchronous work per item still delivers its events in order.
 * - An item is recorded as delivered only after `update` resolves. A failure ends the current cycle
 *   without recording it, so the item is retried on the next cycle rather than skipped. Delivery is
 *   therefore at-least-once, never at-most-once.
 * - A failing cycle does not stop the trigger; only `should_stop()` ends polling.
 * - When the host provides a durable checkpoint, the set of delivered items survives a reload, so items
 *   that arrived while the trigger was down are still delivered. Without one, the first poll establishes
 *   a baseline from whatever the upstream currently returns and those items are never reported.
 * - Nothing is delivered before that baseline exists: if the first poll fails, it is tried again after the
 *   usual interval.
 *
 * ### Single polls
 *
 * When the host asks for a single poll (see `ITriggerCheckpoint.poll`), the function calls `getItems` once,
 * delivers what is new, at most `max_events` items, stores its position once and returns.
 *
 * - Every error is thrown. If items were delivered before it, their position is stored first, so that the
 *   host can keep them; the next poll goes on after them.
 * - The first poll delivers only items that were created at or after the host's `since`, and nothing without a
 *   `since` or a `createdDateField`. Items created more than an hour before the start are old in every poll.
 * - The position also holds the time of the last complete poll, which `updateLastPollTime` receives before the
 *   items are listed, so that a trigger that asks from that time on misses nothing after a long pause.
 *
 * @param opts - The options for the polling function.
 * @param opts.trigger_name - The name of the trigger.
 * @param opts.uniqueField - The unique field of the item to identify new items. All items without a value in it
 * count as the same item: once one was delivered, the others are not, also after a restart.
 * @param opts.getItems - A function that returns a promise resolving to an array of items.
 * @param opts.contentOf - Returns the content of an item, for a trigger that reports changes and whose service lists the
 * changed items, but not when they were changed. An item is delivered again if its content is not the one that was
 * delivered last. Without it, an item is delivered once. Not used in single polls.
 * @param opts.orderKey - Optional accessor returning an item's position in the feed; when given, items
 * are sorted ascending by it instead of the page simply being reversed.
 * @param opts.createdDateField - Optional field of the item with its creation time, for single polls only; it
 * also orders the items if there is no `orderKey`.
 * @param opts.createdSeconds - Returns the creation time of an item in seconds, for a trigger whose items can become
 * visible long after they were created: an item that is older than the start of the trigger is never delivered. The
 * start is stored with the position.
 * @param opts.keyVersion - The version of the unique key, for a trigger that has ever changed the field
 * it takes the key from; a checkpoint stored under another version is discarded and a fresh baseline
 * taken, so that the change does not replay every current item as new.
 * @param opts.previousKeysOf - Returns the keys that the given items had before `keyVersion` changed, in the same order,
 * for a trigger that can find them out. The items that the stored checkpoint knows by them count as delivered, and the
 * other ones are delivered. It is asked once, for the first list after the change. If it fails, or if the checkpoint
 * knows none of the items, a fresh baseline is taken. Not used in single polls or together with `contentOf`.
 * @param opts.listLimit - The most items that `getItems` returns, for a trigger that does not list all items. When
 * the list or the one before it is full, an unknown item at its end, after everything that was delivered, was behind
 * the end until an item was deleted, and is not delivered. Without the limit such an item is delivered as new. Each
 * trigger states it: `Infinity` if it lists all items, or if a new item can be the last one of the list. Not used in
 * single polls.
 * @param opts.listVersion - The version of the list, for a trigger that has ever changed which items `getItems`
 * returns. A checkpoint stored under another version does not know the items that were not listed then: unless all
 * items fitted into the list before, the ones that are listed now are taken as delivered. Not used in single polls.
 * @param opts.previousListLimit - The most items that `getItems` returned before `listVersion` changed; one page
 * (`DEFAULT_TRIGGER_POLL_ITEM_LIMIT`) by default.
 * @param opts.updateLastPollTime - Receives the time from which the next `getItems` has to list, for a trigger that
 * asks only for the items after a time. It is the time when the last complete poll began, so that an item that was
 * created while that poll ran is listed. It is stored with the position, so that a trigger that starts again asks for
 * the items that were created while it was stopped.
 * @param opts.update - A function that is called with each new item; awaited if it returns a promise.
 * @param opts.should_stop - A function that returns a boolean indicating whether to stop polling.
 *
 * @returns A promise that resolves when the polling stops.
 */
export const pollCreatedItemsForTrigger = async <ItemType extends Record<string, any>>(
  opts: IPollCreatedItemsOptions<ItemType>
) => {
  const poll = getTriggerPoll();

  if (poll) {
    return pollCreatedItemsOnce(opts, poll);
  }

  const {
    trigger_name,
    getItems,
    update,
    should_stop,
    uniqueField,
    contentOf,
    orderKey,
    createdSeconds,
    keyVersion,
    previousKeysOf,
    listLimit = Infinity,
    listVersion,
    previousListLimit = DEFAULT_TRIGGER_POLL_ITEM_LIMIT,
    updateLastPollTime,
  } = opts;

  let delivered = new Set<string | number>();
  let listed = new Set<string | number>();
  let full = false;
  let lastPollTime: string | undefined;
  let sinceMs = Date.now();

  const readItems = async () => {
    const items = await getItems();
    return createdSeconds
      ? items.filter((item) => isSince(createdSeconds(item) * 1000, sinceMs))
      : items;
  };

  const keyOf = (item: ItemType) => {
    const key = keptKeyOf(uniqueKeyOf(item, uniqueField));
    return contentOf ? contentKeyOf(key, contentOf(item)) : key;
  };
  const askFrom = (time: number) => {
    if (updateLastPollTime && Number.isFinite(time)) {
      lastPollTime = new Date(time).toISOString();
      updateLastPollTime(new Date(time));
    }
  };
  const checkpointOf = (): ICreatedItemsCheckpoint => ({
    version: 1,
    ...keyVersionOf(keyVersion),
    ...(listVersion === undefined ? {} : { listVersion }),
    ...(full && { full }),
    ...(lastPollTime && { lastPollTime }),
    ...(createdSeconds && { since: new Date(sinceMs).toISOString() }),
    delivered: Array.from(pruneDelivered(delivered, listed)),
  });

  const reporter = createPollReporter();
  const established = await establishPosition(reporter, should_stop, async () => {
    const restored = loadTriggerCheckpoint<ICreatedItemsCheckpoint>(trigger_name);
    const recognized = restored?.version === 1 && Array.isArray(restored.delivered);

    if (recognized && checkpointKeyMatches(restored, keyVersion)) {
      // resume where the previous run stopped, so items that arrived while the trigger was down are
      // still delivered rather than silently treated as already handled
      delivered = new Set(contentOf ? restored.delivered : restored.delivered.map(keptKeyOf));
      full = !!restored.full;
      const restoredSinceMs = toEpochMs(restored.since);
      if (createdSeconds && Number.isFinite(restoredSinceMs)) {
        sinceMs = restoredSinceMs;
      }
      // a position without the time was stored by an earlier version of the module
      askFrom(toEpochMs(restored.lastPollTime));

      if (restored.listVersion !== listVersion) {
        const items = await readItems();
        full = items.length >= listLimit;

        // if all items fitted into the list before, an item that is not known is new
        if (full || items.length > previousListLimit) {
          listed = new Set(items.map(keyOf));
          listed.forEach((key) => delivered.add(key));
        }

        await saveTriggerCheckpoint(trigger_name, checkpointOf());
      }
    } else {
      // no usable durable position: establish a baseline so that a first start does not replay the whole
      // feed, and store it, so that a restart before the first delivery resumes from it (and so that a
      // checkpoint stored under an old key is replaced)
      const startedMs = Date.now();
      const initialItems = await readItems();
      const known =
        recognized && previousKeysOf && !contentOf
          ? await knownByPreviousKeys(
              trigger_name,
              initialItems,
              restored.delivered,
              previousKeysOf
            )
          : undefined;

      if (restored && !known) {
        Debugger.log(describeDiscardedCheckpoint(trigger_name, recognized, restored, keyVersion));
      }

      listed = new Set(initialItems.map(keyOf));
      delivered = known ? new Set(known.map(keyOf)) : listed;
      // what follows the known items did not fit into the last list if that one was full
      full = initialItems.length >= listLimit || !!(known && restored?.full);
      askFrom(startedMs);
      await saveTriggerCheckpoint(trigger_name, checkpointOf());
    }
  });

  while (established && !should_stop()) {
    try {
      // taken before the request, so that the next poll lists what is created while this one runs
      const startedMs = Date.now();
      const latestItems = await readItems();

      const wasFull = full;
      let complete = true;

      listed = new Set(latestItems.map(keyOf));
      full = latestItems.length >= listLimit;

      if (full || wasFull) {
        for (const item of movedUpItems(latestItems, (item) => delivered.has(keyOf(item)))) {
          delivered.add(keyOf(item));
        }
      }

      for (const item of orderOldestFirst(latestItems, orderKey)) {
        if (should_stop()) {
          complete = false;
          break;
        }

        const id = keyOf(item);

        if (delivered.has(id)) {
          continue;
        }

        // awaited so that an asynchronous update still delivers in order, and so that a failure is
        // caught here rather than surfacing as an unhandled rejection
        await update(item);
        if (contentOf) {
          dropEarlierContent(delivered, String(id));
        }
        delivered.add(id);
        await saveTriggerCheckpoint(trigger_name, checkpointOf());
      }

      delivered = pruneDelivered(delivered, listed);

      // the rest of an incomplete poll is listed again only from the same time on
      if (updateLastPollTime && complete) {
        askFrom(startedMs);
        await saveTriggerCheckpoint(trigger_name, checkpointOf());
      }
      reporter.recovered();
    } catch (error) {
      // end this cycle, not the trigger: items that were not delivered are still not recorded as
      // delivered, so the next cycle retries them
      reporter.failed(error);
    }

    await delayOrCancel(DEFAULT_TRIGGER_POLLING_INTERVAL, should_stop);
  }
};

export interface IUpdatedItemsCursor {
  /** Timestamp (ms since epoch) of the latest seen/delivered item */
  sinceMs: number;
  /**
   * Maximum unique ID seen/delivered at `sinceMs`, for deterministic `(updated, id)` keyset paging. An ID with more than
   * 40 characters is not usable for that: it is kept as a hash.
   */
  lastId?: string | number;
  /**
   * `(id, editTimeMs)` pairs already retained in `lastSeenEdits` within `[floor(sinceMs - retainWindowMs), sinceMs]`,
   * allowing overlap sweeps to exclude already-confirmed `(id, time)` rows on quiet polls without missing
   * re-edits at `t1 < t2 <= sinceMs`.
   */
  seenEditsInWindow?: [string | number, number][];
  /**
   * When `lastSeenEdits` hit `maxRetainedItems` and evicted entries inside the retain window, the newest
   * evicted `(sinceMs, lastId)` so overlap sweeps do not re-fetch evicted entries as duplicates.
   */
  evictedCursor?: { sinceMs: number; lastId?: string | number };
}

/** Default upper cap on retained entries when `retainWindowMs` is set, matching `ODOO_FETCH_ALL_MAX_RECORDS` */
export const DEFAULT_TRIGGER_RETAIN_WINDOW_LIMIT_MAX = 10_000;

/**
 * Polls updated items for a specified trigger and performs an update action on each updated item.
 *
 * Carries the same at-least-once delivery guarantees as {@link pollCreatedItemsForTrigger}; see that
 * function for details. Checkpoints are saved once per poll cycle (in `finally`, preserving partial
 * progress on error or stop) so bursts do not incur O(N^2) sort-and-save overhead. Because of
 * per-poll checkpointing, a hard process crash mid-poll can redeliver up to one poll's batch (50
 * items for non-Odoo triggers, or up to 500 items plus overlap-sweep rows for Odoo).
 *
 * When `retainWindowMs` is set, retained entries are capped at
 * `Math.max(DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX, maxRetainedItems ?? DEFAULT_TRIGGER_RETAIN_WINDOW_LIMIT_MAX)`
 * (a floor of 1,000 and a default of 10,000): if more than that many changes fall inside
 * `retainWindowMs`, the oldest `(time, id)` entries beyond the cap are evicted and tracked via
 * `evictedCursor`, so a late-committing edit at or below `evictedCursor` is not delivered by the
 * overlap sweep (callers needing guaranteed completeness across bursts exceeding the cap should run
 * periodic watermark reconciliation against the upstream API).
 *
 * A single poll works as described for {@link pollCreatedItemsForTrigger}, with the edit time in place of the
 * creation time: with a `since` the first poll delivers the items edited at or after it.
 *
 * @param opts - The options for the polling function.
 * @param opts.trigger_name - The name of the trigger.
 * @param opts.uniqueField - The unique field of the item used to identify it. All items without a value in it
 * count as the same item: once one was delivered, another one is only delivered with a later edit time, also after
 * a restart.
 * @param opts.updatedDateField - The field of the item that contains the date of update.
 * @param opts.getItems - A function that retrieves the items to be polled; receives `undefined` on
 * the baseline (first) poll and the latest `(sinceMs, lastId)` watermark cursor on subsequent polls.
 * @param opts.keyVersion - The version of the unique key; see {@link pollCreatedItemsForTrigger}.
 * @param opts.listLimit - The most items that `getItems` returns, if these are the last edited ones; see
 * {@link pollCreatedItemsForTrigger}. An unknown item of a full list counts as moved up if it was edited before
 * everything in the list that was delivered.
 * @param opts.retainWindowMs - Optional lookback window (ms) relative to the latest seen edit timestamp:
 * when pruning `lastSeenEdits` past `DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX`, entries whose timestamp is
 * within `[floor(maxTime - retainWindowMs), maxTime]` are retained up to `maxRetainedItems` so an overlap
 * sweep over that window does not redeliver already-delivered items as duplicates.
 * @param opts.maxRetainedItems - Optional hard upper bound on retained entries when `retainWindowMs` is
 * set (defaults to `Math.max(DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX, DEFAULT_TRIGGER_RETAIN_WINDOW_LIMIT_MAX)`).
 * @param opts.update - A function that performs an update action on an item; awaited if it returns a promise.
 * @param opts.should_stop - A function that determines whether the polling should stop.
 *
 * @returns A promise that resolves when the polling stops.
 */
export const pollUpdatedItemsForTrigger = async <ItemType extends Record<string, any>>(opts: {
  trigger_name: string;
  uniqueField: keyof ItemType;
  updatedDateField: keyof ItemType;
  getItems: (cursor?: IUpdatedItemsCursor) => Promise<ItemType[]>;
  keyVersion?: number;
  listLimit?: number;
  retainWindowMs?: number;
  maxRetainedItems?: number;
  update: (data: ItemType) => void | Promise<void>;
  should_stop: () => boolean;
}) => {
  const {
    trigger_name,
    getItems,
    update,
    should_stop,
    uniqueField,
    updatedDateField,
    keyVersion,
    listLimit = Infinity,
    retainWindowMs,
    maxRetainedItems,
  } = opts;

  const hasRetainWindow = retainWindowMs !== undefined && retainWindowMs > 0;
  const maxCap = Math.max(
    DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX,
    maxRetainedItems ??
      (hasRetainWindow
        ? DEFAULT_TRIGGER_RETAIN_WINDOW_LIMIT_MAX
        : DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX)
  );

  let lastSeenEdits = new Map<string | number, number>();
  let lastEvicted: [string | number, number] | undefined;
  let full = false;

  const keyOf = (item: ItemType) => keptKeyOf(uniqueKeyOf(item, uniqueField));
  const getEditTime = (item: ItemType): number => new Date(get(item, updatedDateField)).getTime();

  const compareEntries = (a: [string | number, number], b: [string | number, number]): number => {
    const aFin = Number.isFinite(a[1]);
    const bFin = Number.isFinite(b[1]);
    if (aFin !== bFin) {
      return aFin ? 1 : -1;
    }
    if (aFin && a[1] !== b[1]) {
      return a[1] - b[1];
    }
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  };

  const getWatermarkCursor = (): IUpdatedItemsCursor | undefined => {
    let maxTime: number | undefined;
    let maxId: string | number | undefined;
    for (const [id, time] of lastSeenEdits.entries()) {
      if (!Number.isFinite(time)) {
        continue;
      }
      if (
        maxTime === undefined ||
        time > maxTime ||
        (time === maxTime && (maxId === undefined || id > maxId))
      ) {
        maxTime = time;
        // a cursor has no ID if the item has none
        maxId = id ?? undefined;
      }
    }
    if (maxTime === undefined) {
      return undefined;
    }
    if (!hasRetainWindow) {
      return { sinceMs: maxTime, lastId: maxId };
    }
    const cutoffMs = Math.floor((maxTime - retainWindowMs!) / 1000) * 1000;
    const seenEditsInWindow: [string | number, number][] = [];
    for (const [id, time] of lastSeenEdits.entries()) {
      if (Number.isFinite(time) && time >= cutoffMs) {
        seenEditsInWindow.push([id, time]);
      }
    }
    const evictedCursor =
      lastEvicted && Number.isFinite(lastEvicted[1]) && lastEvicted[1] >= cutoffMs
        ? { sinceMs: lastEvicted[1], lastId: lastEvicted[0] ?? undefined }
        : undefined;
    return {
      sinceMs: maxTime,
      lastId: maxId,
      seenEditsInWindow,
      ...(evictedCursor ? { evictedCursor } : {}),
    };
  };

  const pruneEdits = (edits: Map<string | number, number>): Map<string | number, number> => {
    if (edits.size <= DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX) {
      return edits;
    }

    const sortedEntries = Array.from(edits.entries()).sort(compareEntries);

    if (hasRetainWindow) {
      let maxTime = -Infinity;
      for (const [, time] of sortedEntries) {
        if (Number.isFinite(time) && time > maxTime) {
          maxTime = time;
        }
      }
      if (Number.isFinite(maxTime)) {
        // Floor to whole seconds so any entry returned by a second-granularity overlap sweep
        // [W - retainWindowMs, W] stays retained in lastSeenEdits up to maxCap.
        const cutoffMs = Math.floor((maxTime - retainWindowMs!) / 1000) * 1000;
        const keepFromCount = sortedEntries.length - DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX;
        const keepFromMaxCap = Math.max(0, sortedEntries.length - maxCap);
        const firstWithinWindow = sortedEntries.findIndex(
          ([, time]) => Number.isFinite(time) && time >= cutoffMs
        );
        const startIdx = Math.max(
          keepFromMaxCap,
          firstWithinWindow === -1 ? keepFromCount : Math.min(keepFromCount, firstWithinWindow)
        );
        if (startIdx > 0) {
          const newestEvicted = sortedEntries[startIdx - 1];
          if (
            Number.isFinite(newestEvicted[1]) &&
            (!lastEvicted || compareEntries(newestEvicted, lastEvicted) > 0)
          ) {
            lastEvicted = newestEvicted;
          }
        }
        return new Map(sortedEntries.slice(startIdx));
      }
    }

    return new Map(sortedEntries.slice(-DEFAULT_TRIGGER_SAVED_ITEMS_LIMIT_MAX));
  };

  /** The checkpoint with the newest edits that fit into a position; the newest of the others counts as evicted. */
  const checkpointOf = (kept: Map<string | number, number>): IUpdatedItemsCheckpoint => {
    const texts = Array.from(kept.entries(), editToText);
    const sizeOf = (text: string) => text.length + STORED_TEXT_OVERHEAD;
    let size = texts.reduce((sum, text) => sum + sizeOf(text), 0);
    let seen = texts;
    let evicted = lastEvicted;

    if (size > MAX_STORED_EDITS_SIZE) {
      const sorted = Array.from(kept.entries()).sort(compareEntries);
      let dropped = 0;

      while (size > MAX_STORED_EDITS_SIZE) {
        size -= sizeOf(editToText(sorted[dropped++]));
      }

      const newest = sorted[dropped - 1];
      seen = sorted.slice(dropped).map(editToText);
      evicted =
        Number.isFinite(newest[1]) && (!evicted || compareEntries(newest, evicted) > 0)
          ? newest
          : evicted;
    }

    return {
      version: 1,
      ...keyVersionOf(keyVersion),
      seen,
      ...(evicted ? { evicted } : {}),
      ...(full && { full }),
    };
  };

  /** As {@link movedUpItems}, by the edit times: the unknown items that were edited before all delivered edits. */
  const movedUpEdits = (items: ItemType[]): ItemType[] => {
    const oldest = items.reduce((time, item) => {
      const previous = lastSeenEdits.get(keyOf(item));
      const edited = getEditTime(item);
      return previous !== undefined && edited <= previous ? Math.min(time, edited) : time;
    }, Infinity);

    return Number.isFinite(oldest)
      ? items.filter((item) => !lastSeenEdits.has(keyOf(item)) && getEditTime(item) < oldest)
      : [];
  };

  // oldest edit first (with uniqueField tie-breaker), so a failure part-way through leaves only newer edits undelivered
  const orderByEdit = (items: ItemType[]): ItemType[] =>
    [...items].sort((left, right) => {
      const diff = getEditTime(left) - getEditTime(right);
      if (diff !== 0) {
        return diff;
      }
      const a = keyOf(left);
      const b = keyOf(right);
      return a < b ? -1 : a > b ? 1 : 0;
    });

  const poll = getTriggerPoll();

  if (poll) {
    // taken before the first request, as for created items
    const startedMs = Date.now();
    const stored = loadPollPosition(trigger_name, isUpdatedItemsPosition);
    const resumed = stored && checkpointKeyMatches(stored, keyVersion) ? stored : undefined;
    const givenSinceMs = stored ? toEpochMs(stored.lastPollTime) : poll.sinceMs;

    // an item without a readable edit time is stored with 0, since `NaN` does not survive the host's storage
    if (resumed) {
      lastSeenEdits = new Map(resumed.edits.map(([id, time]) => [keptKeyOf(id), time || NaN]));
      lastEvicted = resumed.evicted ?? undefined;
    }

    const items = await getItems(resumed ? getWatermarkCursor() : undefined);

    if (!resumed) {
      for (const item of items) {
        if (givenSinceMs === undefined || !isSince(getEditTime(item), givenSinceMs)) {
          lastSeenEdits.set(keyOf(item), getEditTime(item));
        }
      }
    }

    const { more, failure } = await deliverSinglePoll(
      orderByEdit(items),
      poll,
      should_stop,
      (item) => {
        const previous = lastSeenEdits.get(keyOf(item));
        const time = getEditTime(item);

        return (
          previous === undefined ||
          (Number.isFinite(time) && (!Number.isFinite(previous) || time > previous))
        );
      },
      async (item) => {
        await update(item);
        lastSeenEdits.set(keyOf(item), getEditTime(item));
      }
    );

    // the entry of an item that is still listed is never dropped: the item would be delivered again
    const pruned = new Map(pruneEdits(lastSeenEdits));
    for (const item of items) {
      const time = lastSeenEdits.get(keyOf(item));
      if (time !== undefined) {
        pruned.set(keyOf(item), time);
      }
    }

    const position: IUpdatedItemsPosition = {
      version: 1,
      ...keyVersionOf(keyVersion),
      edits: Array.from(pruned.entries(), ([id, time]) => [id, Number.isFinite(time) ? time : 0]),
      ...(lastEvicted ? { evicted: lastEvicted } : {}),
      lastPollTime: new Date(
        more ? (stored ? toEpochMs(stored.lastPollTime) : (givenSinceMs ?? startedMs)) : startedMs
      ).toISOString(),
    };

    await storePollPosition(position, more);

    if (failure) {
      throw failure.error;
    }

    return;
  }

  const reporter = createPollReporter();
  const established = await establishPosition(reporter, should_stop, async () => {
    const restored = loadTriggerCheckpoint<IUpdatedItemsCheckpoint>(trigger_name);
    const edits = restored?.version === 1 ? editsOf(restored) : undefined;

    if (restored && edits && checkpointKeyMatches(restored, keyVersion)) {
      lastSeenEdits = new Map(edits);
      if (isEdit(restored.evicted)) {
        lastEvicted = restored.evicted;
      }
      full = !!restored.full;
      lastSeenEdits = pruneEdits(lastSeenEdits);
    } else {
      if (restored) {
        Debugger.log(describeDiscardedCheckpoint(trigger_name, !!edits, restored, keyVersion));
      }

      const initialItems = await getItems();

      for (const item of initialItems) {
        lastSeenEdits.set(keyOf(item), getEditTime(item));
      }

      full = initialItems.length >= listLimit;
      lastSeenEdits = pruneEdits(lastSeenEdits);
      await saveTriggerCheckpoint(trigger_name, checkpointOf(lastSeenEdits));
    }
  });

  while (established && !should_stop()) {
    try {
      const cursor = getWatermarkCursor();
      const latestItems = await getItems(cursor);

      const wasFull = full;
      full = latestItems.length >= listLimit;

      if (full || wasFull) {
        for (const item of movedUpEdits(latestItems)) {
          lastSeenEdits.set(keyOf(item), getEditTime(item));
        }
      }

      let dirty = false;
      try {
        for (const item of orderByEdit(latestItems)) {
          if (should_stop()) {
            break;
          }

          const id = keyOf(item);
          const previousEditTime = lastSeenEdits.get(id);
          const newEditTime = getEditTime(item);

          if (previousEditTime !== undefined && newEditTime <= previousEditTime) {
            continue;
          }

          await update(item);
          lastSeenEdits.set(id, newEditTime);
          dirty = true;
        }
      } finally {
        if (dirty) {
          lastSeenEdits = pruneEdits(lastSeenEdits);
          await saveTriggerCheckpoint(trigger_name, checkpointOf(lastSeenEdits));
        }
      }
      reporter.recovered();
    } catch (error) {
      reporter.failed(error);
    }

    await delayOrCancel(DEFAULT_TRIGGER_POLLING_INTERVAL, should_stop);
  }
};
