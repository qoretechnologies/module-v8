// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { WINDOWS_TIMEZONES } from './windows-timezones';

export interface IOutlookEventTime {
  dateTime: string;
  timeZone: string;
}

const HALF_HOUR_MS = 30 * 60 * 1000;

const getFormatter = (timezone: string): Intl.DateTimeFormat => {
  const name = timezone.toLowerCase();

  try {
    return new Intl.DateTimeFormat('en-US', {
      // only the table's own entries are names of time zones
      timeZone: Object.hasOwn(WINDOWS_TIMEZONES, name) ? WINDOWS_TIMEZONES[name] : timezone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    throw new Error(
      `The time zone "${timezone}" is not known; use an IANA name such as "Europe/Berlin" or a ` +
        'Windows name such as "Pacific Standard Time"'
    );
  }
};

const getLocalTime = (formatter: Intl.DateTimeFormat, time: number): string => {
  const parts = Object.fromEntries(
    formatter.formatToParts(time).map(({ type, value }) => [type, value])
  );

  return (
    `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}` +
    `T${parts.hour}:${parts.minute}:${parts.second}`
  );
};

/**
 * Returns the start or the end of an event for Microsoft Graph, which takes a local time without an offset
 * and the name of its time zone.
 *
 * The local time is the one in the given time zone, whatever the time zone of the server is.  When clocks are
 * set back (by half an hour to two hours), some local times exist twice: such a time is given in UTC, as its
 * local time does not say which of the two it is.
 *
 * @param name the name of the option, for the text of an error
 * @param value the date and time
 * @param timezone the IANA or Windows name of the time zone
 */
export const getOutlookEventTime = (
  name: string,
  value: string | number | Date,
  timezone: string
): IOutlookEventTime => {
  const time = new Date(value).getTime();

  if (Number.isNaN(time)) {
    throw new Error(`The option "${name}" is not a valid date`);
  }

  const formatter = getFormatter(timezone);
  const dateTime = getLocalTime(formatter, time);
  const isRepeated = [-4, -3, -2, -1, 1, 2, 3, 4].some(
    (steps) => getLocalTime(formatter, time + steps * HALF_HOUR_MS) === dateTime
  );

  return isRepeated
    ? { dateTime: new Date(time).toISOString().slice(0, 19), timeZone: 'UTC' }
    : { dateTime, timeZone: timezone };
};
