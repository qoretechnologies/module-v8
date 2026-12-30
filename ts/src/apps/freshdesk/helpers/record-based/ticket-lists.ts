/**
 * Freshdesk Ticket Lists
 *
 * The list of tickets has only those of the past 30 days unless it is asked for the tickets changed since a date.  The
 * reference does not say whether the second list has the tickets that were never changed, so both lists are read.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { IRecordPage } from '../../../../global/helpers/record-blocks';

type TItem = Record<string, unknown>;

/** Before any ticket, in the form that the service documents for dates */
export const TICKETS_SINCE = '2000-01-01T00:00:00Z';

interface ITicketList {
  params: Record<string, string>;
  page: number;
  items: TItem[];
  hasMore: boolean;
}

/** The value of a field to sort by: a date or a number; NaN if there is none */
const sortValue = (value: unknown): number =>
  typeof value === 'string' ? Date.parse(value) : typeof value === 'number' ? value : NaN;

/**
 * Returns a function that gives the next tickets of both lists in their common order, each ticket once
 *
 * @param readPage reads a page of a list with additional parameters
 * @param orderBy the order of the lists; the service sorts by the creation, the last one first, if there is none
 */
export const createTicketReader = (
  readPage: (params: Record<string, string>, page: number) => Promise<IRecordPage<TItem>>,
  orderBy?: { field: string; direction?: string }
): (() => Promise<IRecordPage<TItem>>) => {
  const lists: ITicketList[] = [{ updated_since: TICKETS_SINCE }, {}].map((params) => ({
    params: params as Record<string, string>,
    page: 1,
    items: [],
    hasMore: true,
  }));
  const [all, recent] = lists;
  const field = orderBy?.field || 'created_at';
  const isDescending = orderBy?.field ? orderBy.direction === 'desc' : true;
  const seen = new Set<unknown>();

  /** Tells if the first ticket of the recent ones comes before the first one of all */
  const isRecentNext = () => {
    if (!all.items.length || !recent.items.length) {
      return !all.items.length;
    }
    const [a, b] = [all, recent].map((list) => sortValue(list.items[0][field]));
    return isDescending ? b > a : b < a;
  };

  return async () => {
    for (const list of lists) {
      if (!list.items.length && list.hasMore) {
        const page = await readPage(list.params, list.page);
        list.page++;
        list.items = [...page.records];
        list.hasMore = page.hasMore;
      }
    }

    const records: TItem[] = [];
    // until the next ticket of a list is not known
    while (lists.every((list) => list.items.length || !list.hasMore)) {
      const item = (isRecentNext() ? recent : all).items.shift();
      if (!item) {
        return { records, hasMore: false };
      }
      if (!seen.has(item.id)) {
        seen.add(item.id);
        records.push(item);
      }
    }
    return { records, hasMore: true };
  };
};
