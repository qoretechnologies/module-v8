// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { runInThisContext } from 'vm';
import { ZOOM_MEETINGS_ALLOWED_PATHS } from '../apps/zoom/allowed-paths/meetings';

// Jest gives a test a copy of process.env; Node.js reads the time zone of the process from the real one
const setServerZone = (zone?: string): void => {
  runInThisContext(
    zone ? `process.env.TZ = ${JSON.stringify(zone)}` : 'delete process.env.TZ; undefined'
  );
};
const originalZone = runInThisContext('process.env.TZ') as string | undefined;

const zoomActions = {
  meetingCreate: ZOOM_MEETINGS_ALLOWED_PATHS['/users/{userId}/meetings'].POST,
  meetingUpdate: ZOOM_MEETINGS_ALLOWED_PATHS['/meetings/{meetingId}'].PATCH,
  webinarCreate: ZOOM_MEETINGS_ALLOWED_PATHS['/users/{userId}/webinars'].POST,
  webinarUpdate: ZOOM_MEETINGS_ALLOWED_PATHS['/webinars/{webinarId}'].PATCH,
};

// the body that an action sends; without a converter, the body is sent as it is
const sentBody = (action: any, body: object): unknown =>
  (action.request_data_converter?.({ body }) ?? { body }).body;

// Qore gives a date to JavaScript as text with microseconds and the offset of the date
describe.each(['UTC', 'Europe/Berlin', 'America/New_York'])('A server in %s', (zone) => {
  beforeAll(() => setServerZone(zone));
  afterAll(() => setServerZone(originalZone));

  it('has the time zone of the row', () => {
    expect(new Date('2026-07-16T12:00:00Z').getHours()).toBe(
      { UTC: 12, 'Europe/Berlin': 14, 'America/New_York': 8 }[zone]
    );
  });

  it('sends the moment that a user picked in a browser', () => {
    // 09:00 in Berlin: the form stores the moment in UTC
    const { request_data_converter } = zoomActions.meetingCreate as any;
    expect(
      request_data_converter({
        body: { timezone: 'Europe/Berlin', start_time: '2026-07-16T07:00:00.000000Z' },
      }).body
    ).toEqual({ timezone: 'Europe/Berlin', start_time: '2026-07-16T07:00:00Z' });
  });

  it.each(Object.entries(zoomActions))(
    'sends the times of the Zoom action %s in UTC',
    (_name, { request_data_converter }: any) => {
      expect(
        request_data_converter({
          body: {
            topic: 'made-up',
            timezone: 'Europe/Berlin',
            start_time: '2026-07-16T21:00:00.000000+02:00',
            recurrence: { type: 1, end_date_time: '2026-12-31T19:30:00.000000-05:00' },
          },
          query: { occurrence_id: '1' },
        })
      ).toEqual({
        body: {
          topic: 'made-up',
          timezone: 'Europe/Berlin',
          start_time: '2026-07-16T19:00:00Z',
          recurrence: { type: 1, end_date_time: '2027-01-01T00:30:00Z' },
        },
        query: { occurrence_id: '1' },
      });
    }
  );

  // the offset of a date is the one of its own moment, not the one of today
  it.each([
    ['before clocks go back in Berlin', '2026-10-25T02:30:00.000000+02:00', '2026-10-25T00:30:00Z'],
    [
      'after clocks went back in Berlin',
      '2026-10-25T02:30:00.000000+01:00',
      '2026-10-25T01:30:00Z',
    ],
    [
      'before clocks go forward in Berlin',
      '2026-03-29T01:59:59.000000+01:00',
      '2026-03-29T00:59:59Z',
    ],
    [
      'after clocks went forward in Berlin',
      '2026-03-29T03:00:00.000000+02:00',
      '2026-03-29T01:00:00Z',
    ],
    [
      'before clocks go back in New York',
      '2026-11-01T01:30:00.000000-04:00',
      '2026-11-01T05:30:00Z',
    ],
    [
      'after clocks went back in New York',
      '2026-11-01T01:30:00.000000-05:00',
      '2026-11-01T06:30:00Z',
    ],
  ])('sends the moment of a meeting %s', (_name, start_time, expected) => {
    expect(sentBody(zoomActions.meetingCreate, { start_time })).toEqual({ start_time: expected });
  });

  it.each(Object.entries(zoomActions))(
    'sends a recurring event over a clock change with the action %s',
    (_name, action) => {
      // every Tuesday at 09:00 in Berlin; the last one is in winter time
      const recurrence = { type: 2, repeat_interval: 1, weekly_days: '3' };
      const body = sentBody(action, {
        type: 8,
        timezone: 'Europe/Berlin',
        start_time: '2026-10-20T09:00:00.000000+02:00',
        recurrence: { ...recurrence, end_date_time: '2026-11-03T09:00:00.000000+01:00' },
      });
      expect(body).toEqual({
        type: 8,
        timezone: 'Europe/Berlin',
        start_time: '2026-10-20T07:00:00Z',
        recurrence: { ...recurrence, end_date_time: '2026-11-03T08:00:00Z' },
      });
    }
  );
});

describe('A request without these dates', () => {
  const { request_data_converter } = zoomActions.meetingCreate as any;

  it.each([
    [undefined],
    [{}],
    [{ query: { occurrence_id: '1' } }],
    [{ body: { topic: 'made-up' } }],
    [{ body: { start_time: undefined, recurrence: { type: 1 } } }],
  ])('of Zoom is not changed: %j', (request) => {
    expect(request_data_converter(request)).toEqual(request);
  });
});

describe('A text that is not a date', () => {
  it.each(['tomorrow', '1990-13-45T00:00:00Z', '17/05/1990'])('is refused: %s', (text) => {
    const { request_data_converter } = zoomActions.meetingCreate as any;
    expect(() => request_data_converter({ body: { start_time: text } })).toThrow('invalid date');
  });
});
