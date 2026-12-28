// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { ZOOM_TRIGGER_KEY_VERSION, ZoomError } from '../apps/zoom/constants';
import { fetchZoomRecords, ZOOM_ALLOWED_VALUES_FETCH_DELAY } from '../apps/zoom/helpers/constants';
import { toZoomDate, toZoomDateTime } from '../apps/zoom/helpers/dates';
import { getZoomMeetingTemplateIdAllowedValues } from '../apps/zoom/helpers/get-meeting-template-allowed-values';
import { getZoomWebinarIdAllowedValues } from '../apps/zoom/helpers/get-webinar-id-allowed-values';
import { getZoomWebinarTemplateIdAllowedValues } from '../apps/zoom/helpers/get-webinar-template-allowed-values';
import {
  NewZoomMeetingSummary,
  NewZoomMeetingTrigger,
  NewZoomWebinarTrigger,
} from '../apps/zoom/triggers';
import { ITriggerCheckpoint, runWithTriggerCheckpoint } from '../global/helpers/trigger-checkpoint';
import ZoomAppEn from '../i18n/en/apps/Zoom';
import { PollHost } from './utils/poll-host';

jest.mock('@qoretechnologies/ts-toolkit', () => ({
  ...jest.requireActual('@qoretechnologies/ts-toolkit'),
  QorusRequest: { get: jest.fn() },
}));

jest.mock('../global/constants', () => ({
  ...jest.requireActual('../global/constants'),
  // keep the tests fast: the real interval is 10 minutes
  DEFAULT_TRIGGER_POLLING_INTERVAL: 5,
}));

const get = QorusRequest.get as unknown as jest.Mock;

/** One request as the Zoom helpers hand it to the HTTP client. */
type TRequest = {
  path: string;
  params: Record<string, string>;
  headers: Record<string, string>;
};

const requests = (): TRequest[] => get.mock.calls.map(([request]) => request);

const TOKEN = 'fixture-token';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const context = (opts: Record<string, unknown> = {}) =>
  ({ conn_opts: { token: TOKEN }, opts }) as any;

/** A failed request as the HTTP client rejects it: Zoom's message, and the response's status. */
const httpFailure = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

type TTestCheckpoint = ITriggerCheckpoint & { saved: Record<string, any>[] };

/** A checkpoint API backed by memory, standing in for the host's durable storage. */
const makeCheckpoint = (initial?: Record<string, any>): TTestCheckpoint => {
  let state = initial;
  const checkpoint: TTestCheckpoint = {
    saved: [],
    get: () => state,
    set: async (next) => {
      state = next;
      checkpoint.saved.push(next);
    },
  };

  return checkpoint;
};

/**
 * Runs a trigger's event function and returns the events it delivered.
 *
 * `respond` answers each request by its index. Requests `0` to `polls - 1` are processed: without a
 * restored checkpoint, request `0` is the baseline and its items are never delivered. Request `polls` is
 * made but not processed, since the poller checks `should_stop` before each item.
 */
const runTrigger = async (
  trigger: any,
  ctx: any,
  respond: (requestIndex: number) => unknown,
  polls: number
): Promise<any[]> => {
  const events: any[] = [];
  let started = 0;

  get.mockImplementation(async () => respond(started++));

  await trigger.event_function(
    ctx,
    (event: any) => {
      events.push(event);
    },
    () => started > polls
  );

  return events;
};

/** Answers every request from `pages`, repeating the last page once they run out. */
const pagesOf = (wrap: (items: any[]) => unknown, pages: any[][]) => (requestIndex: number) =>
  wrap(pages[Math.min(requestIndex, pages.length - 1)]);

beforeEach(() => {
  get.mockReset();
});

describe('Zoom date formats', () => {
  it('formats the calendar day in UTC', () => {
    expect(toZoomDate(new Date('2026-10-05T23:30:00.414-02:00'))).toBe('2026-10-06');
    expect(toZoomDate(new Date('2026-10-05T00:00:00.000Z'))).toBe('2026-10-05');
  });

  it('formats a date-time without milliseconds', () => {
    expect(toZoomDateTime(new Date('2026-10-05T15:48:30.414Z'))).toBe('2026-10-05T15:48:30Z');
    expect(toZoomDateTime(new Date('2026-10-05T15:48:30Z'))).toBe('2026-10-05T15:48:30Z');
    expect(toZoomDateTime(new Date('2026-10-05T17:48:30+02:00'))).toBe('2026-10-05T15:48:30Z');
  });

  it('rejects an invalid date', () => {
    expect(() => toZoomDate(new Date('garbage'))).toThrow(ZoomError);
    expect(() => toZoomDateTime(new Date('garbage'))).toThrow(ZoomError);
    expect(() => toZoomDate('2026-10-05' as unknown as Date)).toThrow(ZoomError);
  });
});

describe('New Meeting Summary trigger', () => {
  const trigger: any = NewZoomMeetingSummary;

  const summaryOf = (meeting_id: number, meeting_uuid: string, at = '2026-10-05T10:00:00Z') => ({
    meeting_id,
    meeting_uuid,
    meeting_host_id: 'host',
    meeting_host_email: 'host@example.com',
    meeting_topic: 'Weekly sync',
    meeting_start_time: at,
    meeting_end_time: at,
    summary_created_time: at,
    summary_start_time: at,
    summary_end_time: at,
    summary_last_modified_time: at,
  });

  const summariesPage = (summaries: any[]) => ({ data: { summaries } });

  it("lists the user's own summaries for the example event", async () => {
    const summary = summaryOf(1, 'instance-1');
    get.mockResolvedValue(summariesPage([summary]));

    await expect(trigger.get_example_event_data(context())).resolves.toEqual(summary);

    const [request] = requests();
    // not `/meetings/meeting_summaries`: that one needs an admin scope a user-managed app cannot hold
    expect(request.path).toBe('/users/me/meeting_summaries');
    expect(request.params).toEqual({ page_size: '300' });
    expect(request.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
  });

  it('has no example event while the account has no summaries', async () => {
    get.mockResolvedValue(summariesPage([]));

    await expect(trigger.get_example_event_data(context())).resolves.toBeNull();
  });

  it('treats a body without a list and without a message as empty', async () => {
    get.mockResolvedValue({ data: {} });

    await expect(trigger.get_example_event_data(context())).resolves.toBeNull();
  });

  it('reports an account without the feature instead of an empty feed', async () => {
    // Zoom's answer on a free account: a 200 with a message and no list
    get.mockResolvedValue({ data: { code: 200, message: 'Only available for Paid account.' } });

    const example = trigger.get_example_event_data(context());

    await expect(example).rejects.toThrow(ZoomError);
    await expect(example).rejects.toThrow(
      'Zoom did not list the meeting summaries: Only available for Paid account.'
    );
  });

  it('wraps a failed request', async () => {
    get.mockRejectedValue(
      httpFailure(
        400,
        'Invalid access token, does not contain scopes:[meeting:read:list_summaries].'
      )
    );

    await expect(trigger.get_example_event_data(context())).rejects.toThrow(
      'Failed to fetch latest meeting summaries: Invalid access token'
    );
  });

  it('fails without a token', async () => {
    await expect(trigger.get_example_event_data({ conn_opts: {} })).rejects.toThrow(ZoomError);
    expect(get).not.toHaveBeenCalled();
  });

  it('polls by the time the summary was created, an hour back of the last poll', async () => {
    const started = Date.now();

    await runTrigger(trigger, context(), () => summariesPage([]), 2);

    const polling = requests();
    expect(polling.length).toBeGreaterThanOrEqual(2);

    for (const request of polling) {
      expect(request.path).toBe('/users/me/meeting_summaries');
      expect(request.params.page_size).toBe('300');
      expect(request.params.time_filter_field).toBe('summary_created_time');
      // the documented date-time format: no milliseconds
      expect(request.params.from).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

      const from = Date.parse(request.params.from);
      expect(started - from).toBeGreaterThanOrEqual(HOUR_MS - 1000);
      expect(Date.now() - from).toBeLessThan(HOUR_MS + 10_000);
    }
  });

  it('reports every instance of a recurring meeting', async () => {
    // two instances of meeting 42: they share the meeting number and differ in the instance UUID
    const first = summaryOf(42, 'instance-a', '2026-10-05T10:00:00Z');
    const second = summaryOf(42, 'instance-b', '2026-10-12T10:00:00Z');

    const events = await runTrigger(
      trigger,
      context(),
      pagesOf(summariesPage, [[], [first], [second, first]]),
      3
    );

    expect(events.map((event) => event.meeting_uuid)).toEqual(['instance-a', 'instance-b']);
  });

  it('does not resume from a checkpoint stored under the old meeting-number key', async () => {
    // the state a previous release stored: meeting numbers, which match no instance UUID
    const checkpoint = makeCheckpoint({ version: 1, delivered: [42] });
    const first = summaryOf(42, 'instance-a');
    const second = summaryOf(42, 'instance-b');

    const events = await runWithTriggerCheckpoint(checkpoint, () =>
      runTrigger(trigger, context(), pagesOf(summariesPage, [[first], [second, first]]), 2)
    );

    // the first poll is a fresh baseline, so the summary already there is not replayed
    expect(events.map((event) => event.meeting_uuid)).toEqual(['instance-b']);
    expect(checkpoint.saved[0]).toEqual({
      version: 1,
      keyVersion: ZOOM_TRIGGER_KEY_VERSION,
      lastPollTime: expect.any(String),
      delivered: ['instance-a'],
    });
    expect(checkpoint.saved.at(-1)).toEqual({
      version: 1,
      keyVersion: ZOOM_TRIGGER_KEY_VERSION,
      lastPollTime: expect.any(String),
      delivered: ['instance-a', 'instance-b'],
    });
  });

  it('resumes from a checkpoint stored under the current key', async () => {
    const checkpoint = makeCheckpoint({
      version: 1,
      keyVersion: ZOOM_TRIGGER_KEY_VERSION,
      delivered: ['instance-a'],
    });
    const first = summaryOf(42, 'instance-a');
    const second = summaryOf(42, 'instance-b');

    const events = await runWithTriggerCheckpoint(checkpoint, () =>
      runTrigger(trigger, context(), pagesOf(summariesPage, [[second, first]]), 1)
    );

    // no baseline: the summary that arrived while the trigger was down is delivered
    expect(events.map((event) => event.meeting_uuid)).toEqual(['instance-b']);
  });
});

describe('New Meeting trigger', () => {
  const trigger: any = NewZoomMeetingTrigger;

  const meetingOf = (id: number, uuid: string, type = 8) => ({
    id,
    uuid,
    host_id: 'host',
    topic: 'Standup',
    agenda: '',
    type,
    start_time: '2026-10-05T09:00:00Z',
    duration: 30,
    timezone: 'UTC',
    created_at: '2026-10-01T00:00:00Z',
    join_url: 'https://zoom.us/j/1',
    pmi: '',
  });

  const meetingsPage = (meetings: any[]) => ({ data: { meetings } });

  /** Two instances of recurring meeting 42, newest first, as the pages of three polls. */
  const recurringPages = [
    [],
    [meetingOf(42, 'instance-a')],
    [meetingOf(42, 'instance-b'), meetingOf(42, 'instance-a')],
  ];

  it('asks for the configured kind of meeting over a UTC calendar-day window', async () => {
    const started = Date.now();

    await runTrigger(
      trigger,
      context({ meeting_event_type: 'previous_meetings' }),
      () => meetingsPage([]),
      1
    );

    const polling = requests();
    expect(polling.length).toBeGreaterThanOrEqual(1);

    // the day before the poll, in UTC; both candidates in case the test runs across midnight
    const expectedFrom = [started, Date.now()].map((at) => toZoomDate(new Date(at - DAY_MS)));

    for (const request of polling) {
      expect(request.path).toBe('/users/me/meetings');
      expect(request.params.type).toBe('previous_meetings');
      expect(request.params.page_size).toBe('300');
      expect(request.params.timezone).toBe('UTC');
      // the documented date format: a calendar day, no time
      expect(request.params.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(expectedFrom).toContain(request.params.from);
      expect(request.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    }
  });

  it.each(['live', 'previous_meetings'])(
    'reports every instance of a recurring meeting for %s',
    async (meeting_event_type) => {
      const events = await runTrigger(
        trigger,
        context({ meeting_event_type }),
        pagesOf(meetingsPage, recurringPages),
        3
      );

      expect(events.map((event) => event.uuid)).toEqual(['instance-a', 'instance-b']);
    }
  );

  it('reports a recurring meeting once when it is created', async () => {
    const events = await runTrigger(
      trigger,
      context({ meeting_event_type: 'upcoming' }),
      pagesOf(meetingsPage, recurringPages),
      3
    );

    // the series is one meeting: its occurrences share the meeting number
    expect(events.map((event) => event.uuid)).toEqual(['instance-a']);
  });

  it('names the kind of meeting on the event', async () => {
    const events = await runTrigger(
      trigger,
      context({ meeting_event_type: 'live' }),
      pagesOf(meetingsPage, [[], [meetingOf(2, 'b', 99), meetingOf(1, 'a', 8)]]),
      2
    );

    expect(events.map((event) => event.meeting_type_name)).toEqual([
      'Recurring Meeting with fixed time',
      'Unknown Meeting Type',
    ]);
  });

  it('does not resume from a checkpoint stored under the old meeting-number key', async () => {
    const checkpoint = makeCheckpoint({ version: 1, delivered: [42] });

    const events = await runWithTriggerCheckpoint(checkpoint, () =>
      runTrigger(
        trigger,
        context({ meeting_event_type: 'live' }),
        pagesOf(meetingsPage, recurringPages.slice(1)),
        2
      )
    );

    expect(events.map((event) => event.uuid)).toEqual(['instance-b']);
    expect(checkpoint.saved[0]).toEqual({
      version: 1,
      keyVersion: ZOOM_TRIGGER_KEY_VERSION,
      listVersion: 2,
      lastPollTime: expect.any(String),
      delivered: ['instance-a'],
    });
  });

  it('shows an example of the kind of meeting being set up', async () => {
    const meeting = meetingOf(7, 'instance-7', 2);
    get.mockResolvedValue(meetingsPage([meeting]));

    await expect(
      trigger.get_example_event_data(context({ meeting_event_type: 'previous_meetings' }))
    ).resolves.toEqual({ ...meeting, meeting_type_name: 'Scheduled Meeting' });

    const [request] = requests();
    expect(request.path).toBe('/users/me/meetings');
    // the example is not a poll: no window
    expect(request.params).toEqual({ page_size: '300', type: 'previous_meetings' });
  });

  it('shows an upcoming meeting as the example before the kind is chosen', async () => {
    get.mockResolvedValue(meetingsPage([]));

    await expect(trigger.get_example_event_data(context())).resolves.toBeNull();

    // Zoom's own default lists the meetings running right now, which is nearly always nothing
    expect(requests()[0].params.type).toBe('upcoming');
  });

  it('wraps a failed request', async () => {
    get.mockRejectedValue(httpFailure(401, 'Invalid access token.'));

    await expect(trigger.get_example_event_data(context())).rejects.toThrow(
      'Failed to fetch latest meetings: Invalid access token.'
    );
  });

  it('fails without the event type', async () => {
    await expect(trigger.event_function(context(), jest.fn(), () => true)).rejects.toThrow(
      ZoomError
    );
    expect(get).not.toHaveBeenCalled();
  });
});

describe('webinar choices', () => {
  const webinar = {
    id: 95000123456,
    uuid: 'K9b1/abc+def==',
    topic: 'Launch',
    agenda: 'Q4 launch',
    start_time: '2026-10-06T10:00:00Z',
    duration: 60,
    timezone: 'UTC',
  };

  const webinarsPage = (webinars: any[], next_page_token?: string) => ({
    data: { webinars, page_size: 100, total_records: webinars.length, next_page_token },
  });

  it('offers the integer webinar ID, which every webinar endpoint accepts', async () => {
    get.mockResolvedValue(webinarsPage([webinar]));

    await expect(getZoomWebinarIdAllowedValues(context())).resolves.toEqual([
      {
        value: '95000123456',
        display_name: 'Launch',
        desc: 'Start Time: 2026-10-06T10:00:00Z\nDuration: 60 minutes\nTimezone: UTC\nAgenda: Q4 launch',
      },
    ]);

    const [request] = requests();
    expect(request.path).toBe('/users/me/webinars');
    expect(request.params).toEqual({ page_size: '100' });
  });

  it('lists the webinars of the user the action names', async () => {
    get.mockResolvedValue(webinarsPage([]));

    await expect(getZoomWebinarIdAllowedValues(context({ userId: 'u-1' }))).resolves.toEqual([]);

    expect(requests()[0].path).toBe('/users/u-1/webinars');
  });

  it('reports a missing Webinar plan instead of an empty list', async () => {
    get.mockRejectedValue(
      httpFailure(400, 'Webinar plan is missing. Available for Pro, Business and Enterprise.')
    );

    const values = getZoomWebinarIdAllowedValues(context());

    await expect(values).rejects.toThrow(ZoomError);
    await expect(values).rejects.toThrow(
      'Failed to fetch Zoom webinars: HTTP 400: Webinar plan is missing.'
    );
  });

  it('fails without a token', async () => {
    await expect(getZoomWebinarIdAllowedValues({ conn_opts: {} } as any)).rejects.toThrow(
      ZoomError
    );
    expect(get).not.toHaveBeenCalled();
  });
});

describe('template choices', () => {
  it.each([
    ['meeting', getZoomMeetingTemplateIdAllowedValues, 'meeting_templates', 'Meeting Template'],
    ['webinar', getZoomWebinarTemplateIdAllowedValues, 'webinar_templates', 'Webinar Template'],
  ])(
    'lists the %s templates of the user the action names',
    async (_kind, choices, object, type) => {
      get.mockResolvedValue({ data: { templates: [{ id: 't-1', name: 'Standup', type: 1 }] } });

      await expect(choices(context({ userId: 'u-1' }))).resolves.toEqual([
        { value: 't-1', display_name: 'Standup', desc: `Type: ${type}\nID: t-1` },
      ]);
      expect(requests()[0].path).toBe(`/users/u-1/${object}`);

      get.mockClear();
      await choices(context());
      expect(requests()[0].path).toBe(`/users/me/${object}`);
    }
  );
});

describe('fetchZoomRecords', () => {
  const records = (overrides: Record<string, unknown> = {}) =>
    fetchZoomRecords<{ id: number }, 'webinars'>({
      token: TOKEN,
      path: '/users/me/webinars',
      object: 'webinars',
      ...overrides,
    });

  const page = (ids: number[], next_page_token?: string) => ({
    data: {
      webinars: ids.map((id) => ({ id })),
      page_size: 100,
      total_records: ids.length,
      next_page_token,
    },
  });

  it('collects every page, continuing with the page token', async () => {
    get.mockResolvedValueOnce(page([1, 2], 'page-2')).mockResolvedValueOnce(page([3]));

    await expect(records()).resolves.toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);

    const [first, second] = requests();
    expect(first.params).toEqual({ page_size: '100' });
    expect(second.params).toEqual({ page_size: '100', next_page_token: 'page-2' });
  });

  it('rejects a failed first page as a ZoomError, never an empty list', async () => {
    get.mockRejectedValue(httpFailure(401, 'Invalid access token.'));

    const result = records();

    await expect(result).rejects.toThrow(ZoomError);
    await expect(result).rejects.toThrow(
      'Failed to fetch Zoom webinars: HTTP 401: Invalid access token.'
    );
  });

  it('rejects a failed later page rather than returning the pages before it', async () => {
    get
      .mockResolvedValueOnce(page([1], 'page-2'))
      .mockRejectedValueOnce(httpFailure(429, 'Too many requests.'));

    await expect(records()).rejects.toThrow(
      'Failed to fetch Zoom webinars: HTTP 429: Too many requests.'
    );
  });

  it('names a failure that has no HTTP status', async () => {
    get.mockRejectedValue(new Error('socket hang up'));

    await expect(records()).rejects.toThrow('Failed to fetch Zoom webinars: socket hang up');
  });

  it('returns an empty list for an empty page', async () => {
    get.mockResolvedValue(page([]));

    await expect(records()).resolves.toEqual([]);
  });

  it('returns an empty list when the response carries no data', async () => {
    get.mockResolvedValueOnce(undefined);
    await expect(records()).resolves.toEqual([]);

    get.mockResolvedValueOnce({});
    await expect(records()).resolves.toEqual([]);
  });

  it('stops once maxResults items are collected', async () => {
    get.mockResolvedValue(page([1, 2], 'more'));

    await expect(records({ maxResults: 2 })).resolves.toEqual([{ id: 1 }, { id: 2 }]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('New Webinar trigger', () => {
  const trigger: any = NewZoomWebinarTrigger;
  const webinarsPage = (webinars: any[]) => ({ data: { webinars } });

  it('reports a new webinar and names its kind', async () => {
    const events = await runTrigger(
      trigger,
      context(),
      pagesOf(webinarsPage, [
        [{ id: 1, type: 5 }],
        [
          { id: 3, type: 7 },
          { id: 2, type: 9 },
          { id: 1, type: 5 },
        ],
      ]),
      2
    );

    expect(events).toEqual([
      { id: 2, type: 9, webinar_type_name: 'Recurring Webinar with fixed time' },
      { id: 3, type: 7, webinar_type_name: 'Unknown Webinar Type' },
    ]);
    expect(requests()[0]).toEqual({
      path: '/users/me/webinars',
      params: { page_size: '300', type: 'upcoming' },
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
  });

  it('shows the first upcoming webinar as the example', async () => {
    get.mockResolvedValue(webinarsPage([{ id: 1, type: 5 }]));

    await expect(trigger.get_example_event_data(context())).resolves.toEqual({
      id: 1,
      type: 5,
      webinar_type_name: 'Webinar',
    });
  });

  it('wraps a failed request', async () => {
    get.mockRejectedValue(httpFailure(401, 'Invalid access token.'));

    await expect(trigger.get_example_event_data(context())).rejects.toThrow(
      'Failed to fetch latest webinars: Invalid access token.'
    );
  });
});

describe('single polls', () => {
  const NOW = Date.parse('2026-12-23T12:00:00Z');
  let now = NOW;

  const at = (hours: number) => new Date(NOW + hours * HOUR_MS).toISOString().replace('.000', '');

  beforeEach(() => {
    now = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const poll = (
    host: PollHost,
    trigger: any,
    opts: Record<string, unknown> = {},
    request?: { max_events?: number; since?: any }
  ) =>
    host.poll(
      (update, should_stop) => trigger.event_function(context(opts), update, should_stop),
      request
    );

  /** The listings of the three triggers, with what each of them needs to know about an item. */
  const listings = [
    {
      name: 'meetings',
      trigger: NewZoomMeetingTrigger,
      opts: { meeting_event_type: 'upcoming' },
      object: 'meetings',
      label: 'meetings',
      key: 'id',
      created: 'created_at',
    },
    {
      name: 'webinars',
      trigger: NewZoomWebinarTrigger,
      opts: {},
      object: 'webinars',
      label: 'webinars',
      key: 'id',
      created: 'created_at',
    },
    {
      name: 'meeting summaries',
      trigger: NewZoomMeetingSummary,
      opts: {},
      object: 'summaries',
      label: 'meeting summaries',
      key: 'meeting_uuid',
      created: 'summary_created_time',
    },
  ];

  describe.each(listings)('of new $name', ({ trigger, opts, object, label, key, created }) => {
    // Zoom's meeting and webinar numbers have up to 11 digits
    const numberOf = (id: number) => (key === 'id' ? 85_746_065_000 + id : `uuid/${id}+=`);
    const item = (id: number, hours: number) => ({ [key]: numberOf(id), [created]: at(hours) });
    const keys = (events: any[]) => events.map((event) => event[key]);

    /** Answers as Zoom does: at most `page_size` items, and a token for the next page if there is one. */
    const zoomLists = (items: any[]) =>
      get.mockImplementation(async ({ params }: TRequest) => {
        const from = Number(params.next_page_token?.slice(1) ?? 0);
        const to = from + Number(params.page_size);

        return {
          data: {
            [object]: items.slice(from, to),
            next_page_token: to < items.length ? `p${to}` : '',
          },
        };
      });

    it('finds a new one behind the first 50, and no old one that moves up', async () => {
      const host = new PollHost();
      const old = Array.from({ length: 54 }, (_, i) => item(i + 1, -2));

      zoomLists(old);
      expect((await poll(host, trigger, opts)).events).toEqual([]);

      now += HOUR_MS;
      zoomLists([...old.slice(0, 53), item(99, 0.5), old[53]]);
      expect(keys((await poll(host, trigger, opts)).events)).toEqual([numberOf(99)]);

      now += HOUR_MS;
      zoomLists([...old.slice(4, 53), item(99, 0.5), old[53]]);
      expect(await poll(host, trigger, opts)).toMatchObject({ events: [], more: false });
    });

    it('reads every page', async () => {
      const host = new PollHost();
      const items = Array.from({ length: 650 }, (_, i) => item(i + 1, 1));

      zoomLists([]);
      await poll(host, trigger, opts);
      get.mockClear();
      zoomLists(items);
      const { events, more } = await poll(host, trigger, opts, { max_events: 1000 });

      expect(more).toBe(false);
      expect(new Set(keys(events)).size).toBe(650);

      const params = requests().map((request) => request.params);
      expect(params.map(({ page_size, next_page_token }) => [page_size, next_page_token])).toEqual([
        ['300', undefined],
        ['300', 'p300'],
        ['300', 'p600'],
      ]);
      // the other parameters are the same for every page
      const others = params.map(({ next_page_token: _, ...rest }) => rest);
      expect(others[1]).toEqual(others[0]);
      expect(others[2]).toEqual(others[0]);
    });

    it('delivers in the first poll what was created since the trigger was set up', async () => {
      const host = new PollHost();
      now += HOUR_MS;
      zoomLists([item(3, 0.5), item(2, 0), item(1, -0.5)]);

      const { events } = await poll(host, trigger, opts, { since: new Date(NOW) });

      expect(keys(events)).toEqual([numberOf(2), numberOf(3)]);
    });

    it('does not report an old one that is listed later', async () => {
      const host = new PollHost();

      zoomLists([]);
      await poll(host, trigger, opts);
      now += HOUR_MS;
      zoomLists([item(1, -24 * 200), item(2, 0.5)]);

      expect(keys((await poll(host, trigger, opts)).events)).toEqual([numberOf(2)]);
      expect(host.position.delivered).toEqual([numberOf(2)]);
    });

    it('reports one that Zoom lists only later, if it was created after the start', async () => {
      const host = new PollHost();
      const reported: [number, unknown[]][] = [];

      zoomLists([]);
      await poll(host, trigger, opts);

      for (let day = 1; day <= 62; ++day) {
        now = NOW + day * DAY_MS;
        // the first was created before the start of the trigger, the second 12 hours after it
        zoomLists(day >= 60 ? [item(1, -2), item(2, 12)] : []);
        const { events } = await poll(host, trigger, opts);

        if (events.length) {
          reported.push([day, keys(events)]);
        }
      }

      expect(reported).toEqual([[60, [numberOf(2)]]]);
    });

    it('stops at a page that Zoom lists twice', async () => {
      get.mockResolvedValue({ data: { [object]: [item(1, 1)], next_page_token: 'same' } });
      const host = new PollHost();

      const { error, stores } = await poll(host, trigger, opts);

      expect(error).toEqual(new ZoomError(`Zoom listed the same page of the ${label} twice`));
      expect(stores).toBe(0);
      expect(get).toHaveBeenCalledTimes(2);
    });

    it('reports a message in place of the list, on any page', async () => {
      const message = { data: { code: 200, message: 'Only available for Paid account.' } };
      const failure = new ZoomError(
        `Zoom did not list the ${label}: Only available for Paid account.`
      );

      get.mockResolvedValueOnce(message);
      expect(await poll(new PollHost(), trigger, opts)).toMatchObject({
        error: failure,
        stores: 0,
      });

      get
        .mockResolvedValueOnce({ data: { [object]: [item(1, 1)], next_page_token: 'p1' } })
        .mockResolvedValueOnce(message);
      expect(await poll(new PollHost(), trigger, opts)).toMatchObject({
        error: failure,
        stores: 0,
      });
    });

    it.each([
      ['no body', undefined],
      ['an empty body', {}],
      ['null for the list', { [object]: null }],
      ['an object for the list', { [object]: {} }],
      ['an empty message', { message: '' }],
    ])('does not take %s for an empty list, on any page', async (_, data) => {
      const failure = new ZoomError(
        `Zoom did not list the ${label}: the answer has no "${object}"`
      );
      const host = new PollHost();
      const old = [item(1, -1), item(2, -2)];

      zoomLists(old);
      await poll(host, trigger, opts);
      const before = host.position;

      get.mockResolvedValueOnce({ data });
      expect(await poll(host, trigger, opts)).toMatchObject({ error: failure, stores: 0 });
      get
        .mockResolvedValueOnce({ data: { [object]: old, next_page_token: 'p1' } })
        .mockResolvedValueOnce({ data });
      expect(await poll(host, trigger, opts)).toMatchObject({ error: failure, stores: 0 });

      // the old ones are not new afterwards
      expect(host.position).toBe(before);
      expect((await poll(host, trigger, opts)).events).toEqual([]);
    });

    it('pauses before each further page', async () => {
      jest.useFakeTimers({ doNotFake: ['Date'] });

      try {
        zoomLists(Array.from({ length: 650 }, (_, i) => item(i + 1, 1)));
        const done = poll(new PollHost(), trigger, opts);

        for (const pages of [1, 2]) {
          await jest.advanceTimersByTimeAsync(0);
          expect(get).toHaveBeenCalledTimes(pages);
          await jest.advanceTimersByTimeAsync(ZOOM_ALLOWED_VALUES_FETCH_DELAY - 1);
          expect(get).toHaveBeenCalledTimes(pages);
          await jest.advanceTimersByTimeAsync(1);
          expect(get).toHaveBeenCalledTimes(pages + 1);
        }

        // and not after the last one
        expect(jest.getTimerCount()).toBe(0);
        expect((await done).error).toBeUndefined();
      } finally {
        jest.useRealTimers();
      }
    });

    it('throws a failed request and keeps the position', async () => {
      const host = new PollHost();
      zoomLists([]);
      await poll(host, trigger, opts);
      const before = host.position;

      get.mockRejectedValue(httpFailure(401, 'Invalid access token.'));
      const { error, stores } = await poll(host, trigger, opts);

      expect(error).toBeInstanceOf(ZoomError);
      expect(String(error)).toContain(`Failed to fetch latest ${label}: Invalid access token.`);
      expect(stores).toBe(0);
      expect(host.position).toBe(before);
    });

    it.each([
      [120, ['300']],
      [650, ['300', '300', '300']],
      [1300, ['300', '300', '300', '300']],
    ])(
      'reads all pages, up to 1,000 of %i items, when the trigger keeps polling',
      async (count, pages) => {
        const wait = global.setTimeout;
        jest
          .spyOn(global, 'setTimeout')
          .mockImplementation(((run: () => void) => wait(run, 0)) as typeof setTimeout);
        zoomLists(Array.from({ length: count }, (_, i) => item(i + 1, 1)));

        await (trigger as any).event_function(
          context(opts),
          jest.fn(),
          () => requests().length > 0
        );

        expect(requests().map(({ params }) => params.page_size)).toEqual(pages);
        expect(requests().map(({ params }) => params.next_page_token)).toEqual(
          pages.map((_, i) => (i ? `p${i * 300}` : undefined))
        );
      }
    );
  });

  it('finds a summary that was created during a pause of eight hours', async () => {
    const host = new PollHost();
    const summary = (id: string, hours: number) => ({
      meeting_uuid: id,
      summary_created_time: at(hours),
    });
    const all = [summary('3 h ago', 5), summary('30 min ago', 7.5), summary('old', -5)];
    // Zoom lists only what was created from the time that the request names
    get.mockImplementation(async ({ params }: TRequest) => ({
      data: {
        summaries: all.filter(
          ({ summary_created_time }) =>
            Date.parse(summary_created_time) >= Date.parse(params.from) &&
            Date.parse(summary_created_time) <= now
        ),
      },
    }));

    await poll(host, NewZoomMeetingSummary);
    now += 8 * HOUR_MS;
    const { events } = await poll(host, NewZoomMeetingSummary);

    expect(events.map(({ meeting_uuid }) => meeting_uuid)).toEqual(['3 h ago', '30 min ago']);
    // an hour back of the last poll, as when the trigger keeps polling
    expect(requests().at(-1)?.params.from).toBe('2026-12-23T11:00:00Z');
  });

  it.each(['live', 'previous_meetings'])(
    'reports every instance for %s, and never by the creation of the meeting',
    async (meeting_event_type) => {
      const host = new PollHost();
      const instance = (uuid: string) => ({ id: 42, uuid, type: 8, created_at: at(-24 * 300) });
      const opts = { meeting_event_type };
      const list = (...uuids: string[]) =>
        get.mockResolvedValue({ data: { meetings: uuids.map(instance) } });

      list('a');
      const first = await poll(host, NewZoomMeetingTrigger, opts, { since: new Date(NOW - 1) });
      expect(first.events).toEqual([]);

      now += HOUR_MS;
      list('c', 'b', 'a');
      const { events } = await poll(host, NewZoomMeetingTrigger, opts);
      expect(events.map(({ uuid }) => uuid)).toEqual(['b', 'c']);
      expect(events[0].meeting_type_name).toBe('Recurring Meeting with fixed time');
      expect(requests().at(-1)?.params).toEqual({
        page_size: '300',
        type: meeting_event_type,
        from: '2026-12-22',
        timezone: 'UTC',
      });
    }
  );
});

describe('the texts of the triggers', () => {
  const CATALOGS = join(
    __dirname,
    '../../../qlib/TypeScriptActionInterface/i18n/data-provider.Wm9vbQ'
  );

  /** The text of a message of the app in every language of the module's catalogs. */
  const translationsOf = (english: string): Record<string, string> =>
    Object.fromEntries(
      readdirSync(CATALOGS).map((file) => {
        const [{ messages }] = Object.values<any>(
          JSON.parse(readFileSync(join(CATALOGS, file), 'utf8')).locales
        );
        const message = Object.values<any>(messages).find(({ source }) => source === english);

        return [file.replace('.json', ''), message?.message];
      })
    );

  const { new_meeting, new_webinar } = ZoomAppEn.triggers;
  const eventTypeText = new_meeting.options.meeting_event_type.longDesc;

  it('names each kind of meeting that can be chosen, and no other, in every language', () => {
    const choices = (NewZoomMeetingTrigger.options as any).meeting_event_type.allowed_values.map(
      ({ value }: { value: string }) => value
    );
    const texts = { en: eventTypeText, ...translationsOf(eventTypeText) };

    expect(choices).toEqual(['upcoming', 'previous_meetings', 'live']);
    expect(Object.keys(texts)).toHaveLength(14);

    for (const [language, text] of Object.entries(texts)) {
      // the values are the only words in quotation marks that are written in small Latin letters
      const named = [
        ...(text ?? '').matchAll(
          /["\u201e\u00ab\u300c]\s?([a-z_]+)\s?["\u201c\u201d\u00bb\u300d]/g
        ),
      ];

      expect([language, [...new Set(named.map(([, value]) => value))].sort()]).toEqual([
        language,
        [...choices].sort(),
      ]);
    }
  });

  it('say in every language how far ahead Zoom lists meetings', () => {
    const texts = { en: eventTypeText, ...translationsOf(eventTypeText) };

    for (const [language, text] of Object.entries(texts)) {
      // "a maximum of 6 months of meeting data" in the description of Zoom's API
      expect([language, text?.match(/\d+/g)]).toEqual([language, ['6']]);
    }
  });

  it('do not promise a value that the list of webinars does not have', () => {
    const texts = { en: new_webinar.longDesc, ...translationsOf(new_webinar.longDesc) };

    expect(Object.keys(texts)).toHaveLength(14);

    for (const [language, text] of Object.entries(texts)) {
      // the URL to join is the only one
      expect([language, text?.match(/URL/g)?.length]).toEqual([language, 1]);
    }
  });
});
