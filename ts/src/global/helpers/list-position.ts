// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/** So many pages in a row can have no entries before the read of a list ends with an error */
export const MAX_EMPTY_PAGES = 100;

/** The number of the last pages in a row without entries, for each list that is being read */
const emptyPages = new WeakMap<Set<string>, number>();

/**
 * Gives the position of the next page of a list that is read page by page: only one that no earlier page gave.  Without
 * a new position the list cannot be completed, and a further request would get the same page again.
 *
 * A page without entries doesn't end a list that goes on after it.  A service that gives new positions without an end,
 * but no entries, is stopped by MAX_EMPTY_PAGES.
 * @param list the app and the list, for the error
 * @param entries how many entries the page has that gave the position; a list that knows its entries gives the number
 * of new ones
 */
export const nextListPosition = (
  position: string | null | undefined,
  seen: Set<string>,
  list?: string,
  entries?: number
): string => {
  if (!position || seen.has(position)) {
    throw new Error(
      `${list ? `${list}: ` : ''}The list is incomplete: the service said that it has more entries, but not where they start`
    );
  }
  const empty = entries === 0 ? (emptyPages.get(seen) ?? 0) + 1 : 0;
  if (empty >= MAX_EMPTY_PAGES) {
    throw new Error(
      `${list ? `${list}: ` : ''}The list is incomplete: the service gave ${empty} pages in a row without new entries`
    );
  }
  emptyPages.set(seen, empty);
  seen.add(position);
  return position;
};

/** The same for a list that ends with the page that gives no position */
export const nextListPositionIfAny = (
  position: string | null | undefined,
  seen: Set<string>,
  list: string,
  entries?: number
): string | undefined => (position ? nextListPosition(position, seen, list, entries) : undefined);

/** Names a list for the error by the last fixed word of its path; the rest of a path can have IDs */
export const nameListByPath = (app: string, path: string): string =>
  `${app}, ${path
    .split('/')
    .filter((part) => part && part !== 'query')
    .pop()}`;
