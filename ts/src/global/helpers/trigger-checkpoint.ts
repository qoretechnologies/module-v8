import { AsyncLocalStorage } from 'node:async_hooks';
import { isDate } from 'lodash';
import { Debugger } from '../../utils/Debugger';

/** What the host asks for when it runs an event function for one poll; see {@link ITriggerCheckpoint.poll}. */
export interface ITriggerPollRequest {
  /** the most events that the poll may deliver */
  max_events: number;
  /** when the trigger was set up, so that the first poll can deliver what was created after that */
  since?: Date | string | number | null;
}

/** A single poll as the polling helpers use it: checked, and with its time in milliseconds since the epoch. */
export interface ITriggerPoll {
  maxEvents: number;
  sinceMs?: number;
}

/**
 * The durable checkpoint API handed to an event function by the Qore side.
 *
 * A checkpoint lets a trigger keep its position in an upstream feed across a host reload. Without one, a
 * restarted trigger has to establish a fresh baseline from whatever the upstream currently returns, which
 * silently skips everything that arrived while it was not running.
 */
export interface ITriggerCheckpoint {
  /** Optional host warning channel. HTTP status, -1 for no response, -2 for other errors, 0 for recovery. */
  reportPoll?: (state: number) => void;
  /**
   * Returns the state stored by the previous run, or `undefined` if there is none.
   *
   * The shape is whatever the trigger stored, so this is deliberately untyped here: the caller knows the
   * shape it wrote and validates it, which {@link loadTriggerCheckpoint} exposes as its type parameter.
   */
  get: () => Record<string, any> | undefined;
  /**
   * Durably stores the replacement state.
   *
   * Only store a position **after** the item it covers has been delivered. Storing it first means a
   * failure loses the item; storing it afterwards means a failure re-delivers it, which is the
   * at-least-once guarantee the checkpoint exists to provide.
   *
   * In a single poll the state covers the events delivered so far, and `more` says that the poll ended before
   * everything new was delivered, so that the host can ask again at once.
   */
  set: (state: Record<string, any>, more?: boolean) => Promise<void> | void;
  /**
   * Present when the host runs the event function for a single poll: it makes one pass over the feed, stores its
   * position once, throws every error, and returns instead of waiting for the next interval.
   */
  poll?: ITriggerPollRequest;
}

/**
 * The checkpoint API for the event function running on the current async call stack.
 *
 * Qore passes the checkpoint API as the fourth argument to an event function. Rather than requiring every
 * trigger to declare and thread that argument through to its polling helper, the action registration wraps
 * each event function and publishes the API here for the duration of the call. `AsyncLocalStorage` keeps it
 * correct when several event sources run concurrently in one JavaScript program: each invocation gets its
 * own store, and the store follows the call across `await` boundaries.
 */
const checkpointStorage = new AsyncLocalStorage<ITriggerCheckpoint>();

/**
 * Runs an event function with the given checkpoint API published for the duration of the call.
 *
 * @param checkpoint - the checkpoint API supplied by the Qore side, if any.
 * @param fn - the event function invocation to run.
 */
export const runWithTriggerCheckpoint = <T>(
  checkpoint: ITriggerCheckpoint | undefined,
  fn: () => T
): T => {
  if (!checkpoint) {
    return fn();
  }

  return checkpointStorage.run(checkpoint, fn);
};

/**
 * Returns the checkpoint API for the running event function, if the host provides one.
 *
 * Returns `undefined` when no host checkpoint callback is configured, in which case a trigger keeps
 * in-memory state only and re-baselines on restart.
 */
export const getTriggerCheckpoint = (): ITriggerCheckpoint | undefined => checkpointStorage.getStore();

/**
 * Returns `true` if the given value looks like a checkpoint API.
 *
 * The value crosses the Qore/JavaScript boundary, so it is validated rather than trusted.
 */
export const isTriggerCheckpoint = (value: unknown): value is ITriggerCheckpoint =>
  !!value &&
  typeof (value as ITriggerCheckpoint).get === 'function' &&
  typeof (value as ITriggerCheckpoint).set === 'function';

/**
 * Returns a time that crossed the host's storage in milliseconds since the epoch, or `NaN` if it is not one.
 *
 * A stored time comes back as the string it was stored as, or as a date if the storage recognizes dates.
 */
export const toEpochMs = (value: unknown): number =>
  isDate(value) || typeof value === 'number' || (typeof value === 'string' && value !== '')
    ? new Date(value).getTime()
    : NaN;

/**
 * Returns the single poll that the host asks for, or `undefined` if the event function is to keep polling.
 *
 * The request crosses the Qore/JavaScript boundary, so it is validated rather than trusted.
 */
export const getTriggerPoll = (): ITriggerPoll | undefined => {
  const request = getTriggerCheckpoint()?.poll;

  if (!request) {
    return undefined;
  }

  const { max_events, since } = request;

  if (!Number.isInteger(max_events) || max_events < 1) {
    throw new Error(`A single poll needs a positive number of events, not ${String(max_events)}`);
  }

  if (since === undefined || since === null) {
    return { maxEvents: max_events };
  }

  const sinceMs = toEpochMs(since);

  if (!Number.isFinite(sinceMs)) {
    throw new Error(`The start time of a single poll is not a time: ${String(since)}`);
  }

  return { maxEvents: max_events, sinceMs };
};

/**
 * Stores a checkpoint without letting a storage failure interrupt event delivery.
 *
 * A checkpoint that is not stored costs re-delivery of already-delivered items after a restart, never a
 * lost item, so a failure here is logged and polling continues.
 *
 * @param trigger_name - the trigger name, for diagnostics.
 * @param state - the state to store.
 */
export const saveTriggerCheckpoint = async (
  trigger_name: string,
  state: Record<string, any>
): Promise<void> => {
  const checkpoint = getTriggerCheckpoint();

  if (!checkpoint) {
    return;
  }

  try {
    await checkpoint.set(state);
  } catch (error) {
    Debugger.log(
      `Could not store the delivery checkpoint for trigger: ${trigger_name}; items already delivered may be delivered again after a restart`,
      error
    );
  }
};

/**
 * Returns a stored state with its numbers as the trigger wrote them.
 *
 * The host stores a whole number as an integer and hands one that does not fit into 32 bits back as a `BigInt`,
 * which equals no number in a `Set` or a `Map`: every item with a long numeric key would look new. A number that
 * JavaScript cannot represent exactly stays a `BigInt`; one that a trigger wrote is always exact, however large.
 */
const restoreNumbers = (value: unknown): unknown => {
  if (typeof value === 'bigint') {
    const number = Number(value);
    return BigInt(number) === value ? number : value;
  }

  if (Array.isArray(value)) {
    return value.map(restoreNumbers);
  }

  return value && typeof value === 'object' && !isDate(value)
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, restoreNumbers(entry)]))
    : value;
};

/**
 * Returns the state stored by the previous run of the current trigger, if any.
 *
 * The stored state crosses a restart and the host's storage, so `T` states what the caller wrote rather
 * than what was read back; callers validate the value before trusting it.
 *
 * @param trigger_name - the trigger name, for diagnostics.
 */
export const loadTriggerCheckpoint = <T = Record<string, any>>(
  trigger_name: string
): T | undefined => {
  const checkpoint = getTriggerCheckpoint();

  if (!checkpoint) {
    return undefined;
  }

  try {
    return restoreNumbers(checkpoint.get()) as T | undefined;
  } catch (error) {
    Debugger.log(`Could not read the delivery checkpoint for trigger: ${trigger_name}`, error);
    return undefined;
  }
};

/**
 * Returns the position that the previous single poll stored, or `undefined` before the first one.
 *
 * Unlike {@link loadTriggerCheckpoint} it does not hide a failure: without its position a poll would count as the
 * first one and skip everything created since the previous poll, so the host has to know.
 *
 * @param trigger_name - the trigger name, for the error.
 * @param isPosition - whether a stored value is a position of the calling helper.
 */
export const loadPollPosition = <T>(
  trigger_name: string,
  isPosition: (value: any) => value is T
): T | undefined => {
  const position = restoreNumbers(getTriggerCheckpoint()?.get());

  if (position === undefined || position === null) {
    return undefined;
  }

  if (!isPosition(position)) {
    throw new Error(`The stored position of trigger ${trigger_name} is not readable`);
  }

  return position;
};

/**
 * Stores the position of a single poll; a failure is thrown, since the host returns only events that a stored
 * position covers.
 *
 * @param position - the position, which covers every event delivered so far.
 * @param more - whether the poll ended before everything new was delivered.
 */
export const storePollPosition = async (
  position: Record<string, any>,
  more: boolean
): Promise<void> => {
  await getTriggerCheckpoint()?.set(position, more);
};
