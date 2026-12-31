// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Returns the day that a date shows as YYYY-MM-DD, or undefined if the value is no date
 *
 * The time and the time zone of the value are left out, not converted: "2026-12-31T00:00:00+01:00" gives "2026-12-31".
 */
export const findDay = (value: unknown): string | undefined => {
  const [, year, month, day] =
    /^(\d{4})-?(\d{2})-?(\d{2})(?=\D|\d{6}(?!\d)|$)/.exec(String(value).trim()) ?? [];
  const text = `${year}-${month}-${day}`;
  // a date that the calendar does not have, "2026-02-30", would become another day
  const date = new Date(`${text}T00:00:00Z`);
  return day && !isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : undefined;
};

/**
 * Returns the day of a date as YYYY-MM-DD, for services that take a day without a time
 *
 * The options for such days are text, "2026-12-31", and not of the type "date": a form stores the start of such a day in
 * the user's time zone as a time in UTC, which is on the day before for a user in the east.  A date of another step
 * comes as "20261231000000", or with its time zone, "2026-12-31T00:00:00+01:00": the day is the one that the value
 * shows, in its own time zone.
 *
 * @param value the date
 * @param label the name of the option, for the error
 * @param ErrorClass the error of the app
 * @throws ErrorClass the value is no date
 */
export const getDay = (
  value: unknown,
  label: string,
  ErrorClass: new (message: string) => Error
): string => {
  const day = findDay(value);
  if (!day) {
    throw new ErrorClass(`${label} must be a date, for example 2026-12-31`);
  }
  return day;
};
