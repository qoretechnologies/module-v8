import NewRow from '../apps/baserow/triggers/new-row.trigger';
import { baserowClient } from '../apps/baserow/client';
import { withCheckpointSupport } from '../ActionsCatalogue';
import { ITriggerCheckpoint } from '../global/helpers/trigger-checkpoint';
import { Debugger } from '../utils/Debugger';

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

jest.mock('../apps/baserow/client', () => ({
  baserowClient: { get: jest.fn() },
}));

const get = baserowClient.get as jest.Mock;

/** The trigger as the catalogue runs it: an event action, whose type also allows a webhook */
const trigger: any = NewRow;

/** A row of the stand-in table */
const row = (id: number) => ({ id, Name: `row ${id}` });

/**
 * Makes the stand-in for the Baserow API: the answers of the row count are given per count request,
 * a number or an error; the row page holds the rows 1 to the last count, as one page does
 */
const standIn = (counts: Array<number | Error>) => {
  const seen = { counts: 0, pages: 0, lastCount: 0 };
  get.mockImplementation(async (path: string) => {
    if (path.endsWith('/count')) {
      const answer = counts[Math.min(seen.counts, counts.length - 1)];
      ++seen.counts;
      if (answer instanceof Error) {
        throw answer;
      }
      seen.lastCount = answer;
      return { count: answer };
    }
    ++seen.pages;
    return { results: Array.from({ length: seen.lastCount }, (_v, i) => row(i + 1)) };
  });
  return seen;
};

const context: any = {
  conn_opts: { token: 'made-up-token', url: 'https://baserow.invalid' },
  opts: { table: 7 },
};

/** A checkpoint API backed by memory, standing in for the host's durable storage */
const makeCheckpoint = (): ITriggerCheckpoint & { saved: Record<string, any>[] } => {
  const cp: ITriggerCheckpoint & { saved: Record<string, any>[]; state?: Record<string, any> } = {
    saved: [],
    get: () => cp.state,
    set: async (state: Record<string, any>) => {
      cp.state = state;
      cp.saved.push(state);
    },
  };
  return cp;
};

const failedPollMessage = 'Error during polling data for trigger: baserow_new_document';

describe('Baserow "new row" trigger with a row count that fails', () => {
  let log: jest.SpyInstance;

  beforeEach(() => {
    get.mockReset();
    log = jest.spyOn(Debugger, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    log.mockRestore();
  });

  it('retries a first look whose count fails and reports no old row', async () => {
    // the first count fails; the table has rows 1 to 3, and row 4 is added from the fourth count on
    const seen = standIn([new Error('Request failed with status code 503'), 3, 3, 4]);
    const delivered: number[] = [];

    await trigger.event_function(
      context,
      (item: any) => {
        delivered.push(item.id);
      },
      () => seen.counts >= 5
    );

    // the failed count is not taken for an empty table: the retry takes rows 1 to 3 as the position
    expect(delivered).toEqual([4]);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith('Error establishing'))).toBe(true);
    // the failed look asked for no page
    expect(seen.pages).toBe(seen.counts - 1);
  });

  it('counts a later look whose count fails as a failed poll, with the position unchanged', async () => {
    // the first look takes rows 1 to 3; the second count fails; row 4 is added from the third on
    const seen = standIn([3, new Error('Request failed with status code 503'), 4]);
    const checkpoint = makeCheckpoint();
    const delivered: number[] = [];
    let storedAtFailure: number | undefined;

    const wrapped: any = withCheckpointSupport(trigger);
    await wrapped.event_function(
      context,
      (item: any) => {
        delivered.push(item.id);
      },
      () => {
        if (seen.counts === 2 && storedAtFailure === undefined) {
          storedAtFailure = checkpoint.saved.length;
        }
        return seen.counts >= 4;
      },
      checkpoint
    );

    expect(delivered).toEqual([4]);
    // the failure is logged as a failed poll, not passed over as an empty table
    expect(log.mock.calls.some((c) => c[0] === failedPollMessage)).toBe(true);
    // nothing was stored by the failed look: the baseline is the only store before row 4
    expect(storedAtFailure).toBe(1);
    expect(checkpoint.saved[0].delivered).toEqual([1, 2, 3]);
    expect(checkpoint.saved[checkpoint.saved.length - 1].delivered).toEqual([1, 2, 3, 4]);
  });
});
