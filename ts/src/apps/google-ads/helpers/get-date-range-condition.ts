// Copyright 2026 Qore Technologies, s.r.o.
import { GoogleAdsError } from '../constants';

/**
 * Returns the day of a date as the API's query language has it
 *
 * The options are text, "2026-12-31", and not of the type "date": a form stores the start of such a day in the user's
 * time zone as a time in UTC, which is on the day before for a user in the east. A date of another step comes as
 * "20261231000000", or with its time zone, "2026-12-31T00:00:00+01:00": the query language takes no time, and the day is
 * the one that the value shows, in its own time zone.
 */
const getDay = (value: unknown, label: string): string => {
  const [, year, month, day] =
    /^(\d{4})-?(\d{2})-?(\d{2})(?=\D|\d{6}(?!\d)|$)/.exec(String(value).trim()) ?? [];
  if (!day) {
    throw new GoogleAdsError(`${label} must be a date, for example 2026-12-31`);
  }
  return `${year}-${month}-${day}`;
};

/**
 * Returns the condition of a query for the dates of a report, or nothing if no range is given
 *
 * @throws GoogleAdsError the range is "Custom" and one of its dates is missing: the report would be for all dates
 */
export const getGoogleAdsDateRangeCondition = (
  date_range?: string,
  start_date?: string,
  end_date?: string
): string | undefined => {
  if (date_range !== 'CUSTOM') {
    return date_range ? `segments.date DURING ${date_range}` : undefined;
  }
  if (!start_date || !end_date) {
    throw new GoogleAdsError('The date range "Custom" requires a start date and an end date');
  }
  return `segments.date BETWEEN '${getDay(start_date, 'Start date')}' AND '${getDay(end_date, 'End date')}'`;
};
