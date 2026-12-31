// Copyright 2026 Qore Technologies, s.r.o.
import { getDay } from '../../../global/helpers/day';
import { GoogleAdsError } from '../constants';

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
  const start = getDay(start_date, 'Start date', GoogleAdsError);
  const end = getDay(end_date, 'End date', GoogleAdsError);
  return `segments.date BETWEEN '${start}' AND '${end}'`;
};
