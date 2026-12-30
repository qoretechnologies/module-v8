// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { runInThisContext } from 'vm';
import { CreateOutlookEvent } from '../apps/outlook/actions';
import { getOutlookEventTime } from '../apps/outlook/helpers/get-event-time';
import { WINDOWS_TIMEZONES } from '../apps/outlook/helpers/windows-timezones';
import { CreateTeamsMeeting, UpdateTeamsMeeting } from '../apps/teams/actions';

const mockSend = jest.fn();

const mockClient = jest.fn(() => ({
  api: (path: string) => ({ post: mockSend, patch: mockSend, path }),
}));

// everything but the client is the library's own, as the app makes its handlers with it
jest.mock('@microsoft/microsoft-graph-client', () => ({
  ...jest.requireActual('@microsoft/microsoft-graph-client'),
  Client: { initWithMiddleware: (options: unknown) => (mockClient as jest.Mock)(options) },
}));

// Jest gives a test a copy of process.env; Node.js reads the time zone of the process from the real one
const setServerZone = (zone?: string): void => {
  runInThisContext(
    zone ? `process.env.TZ = ${JSON.stringify(zone)}` : 'delete process.env.TZ; undefined'
  );
};
const originalZone = runInThisContext('process.env.TZ') as string | undefined;

const context = { conn_opts: { token: 'made-up' } };
const run = async (action: any, data: Record<string, unknown>): Promise<any> => {
  mockSend.mockReset().mockResolvedValue({ id: '1' });
  await action.api_function(data, undefined, context);
  expect(mockSend).toHaveBeenCalledTimes(1);
  const { start, end } = mockSend.mock.calls[0][0];
  return { start, end };
};
const createEvent = (data: Record<string, unknown>) =>
  run(CreateOutlookEvent, { calendarId: '1', title: 'made-up', ...data });

describe.each(['UTC', 'Europe/Berlin', 'America/New_York'])('A server in %s', (zone) => {
  beforeAll(() => setServerZone(zone));
  afterAll(() => setServerZone(originalZone));

  it('has the time zone of the row', () => {
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
    expect(new Date('2026-03-04T12:00:00Z').getHours()).toBe(
      { UTC: 12, 'Europe/Berlin': 13, 'America/New_York': 7 }[zone]
    );
  });

  it('sends the local time in the chosen time zone', async () => {
    expect(
      await createEvent({
        start: '2026-03-04T15:00:00-05:00',
        end: '2026-03-04T16:30:00-05:00',
        timezone: 'America/New_York',
      })
    ).toEqual({
      start: { dateTime: '2026-03-04T15:00:00', timeZone: 'America/New_York' },
      end: { dateTime: '2026-03-04T16:30:00', timeZone: 'America/New_York' },
    });
  });

  it.each([
    ['Europe/Berlin', '2026-07-16T09:00:00', '2026-07-16T10:00:00'],
    ['W. Europe Standard Time', '2026-07-16T09:00:00', '2026-07-16T10:00:00'],
    ['America/New_York', '2026-07-16T03:00:00', '2026-07-16T04:00:00'],
  ])(
    'sends 09:00 picked in a browser in Berlin, with the time zone %s',
    async (timezone, start, end) => {
      // the form stores the moment in UTC; as Qore gives it to the action: with microseconds and an offset
      for (const picked of [
        ['2026-07-16T07:00:00.000Z', '2026-07-16T08:00:00.000Z'],
        ['2026-07-16T07:00:00.000000Z', '2026-07-16T08:00:00.000000Z'],
        ['2026-07-16T03:00:00.000000-04:00', '2026-07-16T10:00:00.000000+02:00'],
      ]) {
        expect(await createEvent({ start: picked[0], end: picked[1], timezone })).toEqual({
          start: { dateTime: start, timeZone: timezone },
          end: { dateTime: end, timeZone: timezone },
        });
      }
    }
  );

  it('sends the same time for a Windows name, whatever its case', async () => {
    for (const timezone of ['Eastern Standard Time', 'eastern standard time']) {
      expect(await createEvent({ start: '2026-07-04T15:00:00-04:00', timezone })).toEqual({
        start: { dateTime: '2026-07-04T15:00:00', timeZone: timezone },
        end: { dateTime: '2026-07-04T16:00:00', timeZone: timezone },
      });
    }
  });

  it('takes a start and an end with offsets of other time zones', async () => {
    expect(
      await createEvent({
        start: '2026-03-04T20:00:00.000000+00:00',
        end: '2026-03-05T02:30:00.000000+05:30',
        timezone: 'America/New_York',
      })
    ).toEqual({
      start: { dateTime: '2026-03-04T15:00:00', timeZone: 'America/New_York' },
      end: { dateTime: '2026-03-04T16:00:00', timeZone: 'America/New_York' },
    });
  });

  it('takes a JavaScript Date', async () => {
    expect(
      await createEvent({
        start: new Date('2026-03-04T20:00:00Z'),
        end: new Date('2026-03-04T21:00:00Z'),
        timezone: 'Asia/Kolkata',
      })
    ).toEqual({
      start: { dateTime: '2026-03-05T01:30:00', timeZone: 'Asia/Kolkata' },
      end: { dateTime: '2026-03-05T02:30:00', timeZone: 'Asia/Kolkata' },
    });
  });

  it('gives an event without an end one hour, also when clocks are set forward', async () => {
    // 02:00 to 03:00 does not exist on this day
    expect(
      await createEvent({ start: '2026-03-29T01:30:00+01:00', timezone: 'Europe/Berlin' })
    ).toEqual({
      start: { dateTime: '2026-03-29T01:30:00', timeZone: 'Europe/Berlin' },
      end: { dateTime: '2026-03-29T03:30:00', timeZone: 'Europe/Berlin' },
    });
  });

  it('moves a local time that does not exist to the same moment after the change', async () => {
    // the option is a moment: 02:30 with the offset of the winter is 03:30 in the summer
    expect(
      await createEvent({
        start: '2026-03-29T02:30:00+01:00',
        end: '2026-03-29T04:00:00+02:00',
        timezone: 'Europe/Berlin',
      })
    ).toEqual({
      start: { dateTime: '2026-03-29T03:30:00', timeZone: 'Europe/Berlin' },
      end: { dateTime: '2026-03-29T04:00:00', timeZone: 'Europe/Berlin' },
    });
  });

  it('has the offset of the day of the event, not of today', async () => {
    for (const [start, dateTime] of [
      ['2026-03-07T12:00:00Z', '2026-03-07T07:00:00'],
      ['2026-03-08T12:00:00Z', '2026-03-08T08:00:00'],
    ]) {
      expect((await createEvent({ start, timezone: 'America/New_York' })).start).toEqual({
        dateTime,
        timeZone: 'America/New_York',
      });
    }
  });

  it('gives a time in UTC if its local time exists twice', async () => {
    expect(
      await createEvent({
        start: '2026-10-25T02:30:00+02:00',
        end: '2026-10-25T02:30:00+01:00',
        timezone: 'W. Europe Standard Time',
      })
    ).toEqual({
      start: { dateTime: '2026-10-25T00:30:00', timeZone: 'UTC' },
      end: { dateTime: '2026-10-25T01:30:00', timeZone: 'UTC' },
    });
    // the hours before and after are not repeated
    expect(
      await createEvent({
        start: '2026-10-25T01:59:59+02:00',
        end: '2026-10-25T03:00:00+01:00',
        timezone: 'Europe/Berlin',
      })
    ).toEqual({
      start: { dateTime: '2026-10-25T01:59:59', timeZone: 'Europe/Berlin' },
      end: { dateTime: '2026-10-25T03:00:00', timeZone: 'Europe/Berlin' },
    });
    // clocks are set back by two hours
    expect(
      ['01:00:00+02:00', '02:30:00+02:00', '01:00:00+00:00', '02:59:59+00:00'].map((time) =>
        getOutlookEventTime('start', `2026-10-25T${time}`, 'Antarctica/Troll')
      )
    ).toEqual(
      [
        '2026-10-24T23:00:00',
        '2026-10-25T00:30:00',
        '2026-10-25T01:00:00',
        '2026-10-25T02:59:59',
      ].map((dateTime) => ({ dateTime, timeZone: 'UTC' }))
    );
    expect(
      ['00:59:59+02:00', '03:00:00+00:00'].map((time) =>
        getOutlookEventTime('start', `2026-10-25T${time}`, 'Antarctica/Troll')
      )
    ).toEqual([
      { dateTime: '2026-10-25T00:59:59', timeZone: 'Antarctica/Troll' },
      { dateTime: '2026-10-25T03:00:00', timeZone: 'Antarctica/Troll' },
    ]);
    // clocks are set back by half an hour only
    expect(
      getOutlookEventTime('start', '2026-04-05T01:45:00+11:00', 'Australia/Lord_Howe')
    ).toEqual({
      dateTime: '2026-04-04T14:45:00',
      timeZone: 'UTC',
    });
  });

  it('gives the days around midnight the right date', async () => {
    expect(
      (await createEvent({ start: '2026-01-01T00:00:00Z', timezone: 'America/New_York' })).start
    ).toEqual({
      dateTime: '2025-12-31T19:00:00',
      timeZone: 'America/New_York',
    });
    expect((await createEvent({ start: '2026-01-01T00:00:00Z', timezone: 'UTC' })).start).toEqual({
      dateTime: '2026-01-01T00:00:00',
      timeZone: 'UTC',
    });
  });

  it('sends the times of a Teams meeting in the same way', async () => {
    const data = {
      subject: 'made-up',
      startDateTime: '2026-03-04T15:00:00-05:00',
      endDateTime: '2026-03-04T21:00:00+00:00',
    };
    for (const [action, extra] of [
      [CreateTeamsMeeting, {}],
      [UpdateTeamsMeeting, { meetingId: '1' }],
    ] as const) {
      expect(await run(action, { ...data, ...extra, timeZone: 'Eastern Standard Time' })).toEqual({
        start: { dateTime: '2026-03-04T15:00:00', timeZone: 'Eastern Standard Time' },
        end: { dateTime: '2026-03-04T16:00:00', timeZone: 'Eastern Standard Time' },
      });
      // without a time zone
      expect(await run(action, { ...data, ...extra })).toEqual({
        start: { dateTime: '2026-03-04T20:00:00', timeZone: 'UTC' },
        end: { dateTime: '2026-03-04T21:00:00', timeZone: 'UTC' },
      });
    }
  });
});

describe('The time zone and the times of an event', () => {
  const refused = async (data: Record<string, unknown>, text: string): Promise<void> => {
    mockSend.mockReset();
    await expect(
      (CreateOutlookEvent as any).api_function(
        { calendarId: '1', title: 'made-up', start: '2026-03-04T15:00:00Z', ...data },
        undefined,
        context
      )
    ).rejects.toThrow(text);
    expect(mockSend).not.toHaveBeenCalled();
  };

  it('are refused before anything is sent if they are missing or not valid', async () => {
    await refused({}, 'timezone');
    await refused(
      { timezone: 'Made-up Standard Time' },
      'The time zone "Made-up Standard Time" is not known'
    );
    // the name of a property of every object is not a time zone
    await refused({ timezone: 'constructor' }, 'The time zone "constructor" is not known');
    await refused({ timezone: 'UTC', start: 'made-up' }, 'The option "start" is not a valid date');
    await refused({ timezone: 'UTC', end: 'made-up' }, 'The option "end" is not a valid date');
  });

  it('have an IANA name for each Windows name', () => {
    expect(Object.keys(WINDOWS_TIMEZONES).length).toBeGreaterThan(130);
    for (const name of Object.keys(WINDOWS_TIMEZONES)) {
      expect(name).toBe(name.toLowerCase());
      expect(getOutlookEventTime('start', '2026-03-04T12:00:00Z', name).timeZone).toBe(name);
    }
  });
});

it.each([
  [503, 1],
  [504, 1],
  [429, 2],
])("creates an event with the library's client: status %d, %d requests", async (status, requests) => {
  const { Client } = jest.requireActual('@microsoft/microsoft-graph-client');
  (mockClient as jest.Mock).mockImplementationOnce((options) => Client.initWithMiddleware(options));
  const headers = { 'Content-Type': 'application/json', 'Retry-After': '0' };
  const send = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async () => new Response('{}', { status, headers }))
    .mockImplementation(async () => new Response('{"id": "1"}', { status: 201, headers }));
  try {
    const result = await (CreateOutlookEvent as any)
      .api_function(
        {
          calendarId: '1',
          title: 'made-up',
          start: '2026-03-04T15:00:00Z',
          timezone: 'UTC',
        },
        undefined,
        context
      )
      .then(
        () => 'created',
        () => 'an error'
      );
    // only 429 says that the event was not created
    expect([send.mock.calls.length, result]).toEqual([
      requests,
      requests === 1 ? 'an error' : 'created',
    ]);
  } finally {
    send.mockRestore();
  }
});
