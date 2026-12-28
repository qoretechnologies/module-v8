// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { DEFAULT_TRIGGER_LIST_LIMIT } from '../constants';

/** One page of a listing. */
export interface ITriggerListPage<ItemType> {
  items: ItemType[] | null | undefined;
  /** what the service gave to ask for the next page; empty after the last one */
  next?: string | null;
}

/**
 * Lists the items that a polling trigger looks at, for a service that cannot list the newest items first: a new item
 * can be on any page.
 *
 * Nothing is returned if a page fails, since the items on it would count as new in a later poll.
 *
 * @param getPage - lists one page; receives `next` of the page before it, and nothing for the first page.
 * @param limit - the most items to list; also the trigger's `listLimit`.
 */
export const listItemsForTrigger = async <ItemType>(
  getPage: (next?: string) => Promise<ITriggerListPage<ItemType>>,
  limit = DEFAULT_TRIGGER_LIST_LIMIT
): Promise<ItemType[]> => {
  const items: ItemType[] = [];
  const asked = new Set<string>();
  let next: string | undefined;

  do {
    const page = await getPage(next);

    items.push(...(page.items ?? []));
    next = page.next || undefined;

    if (next !== undefined) {
      if (asked.has(next)) {
        throw new Error('The service listed the same page twice');
      }

      asked.add(next);
    }
  } while (next !== undefined && items.length < limit);

  return items.slice(0, limit);
};
