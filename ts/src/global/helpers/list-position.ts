// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Gives the position of the next page of a list that is read page by page: only one that no earlier page gave.  Without
 * a new position the list cannot be completed, and a further request would get the same page again.
 * @param list the app and the list, for the error
 */
export const nextListPosition = (
  position: string | null | undefined,
  seen: Set<string>,
  list?: string
): string => {
  if (!position || seen.has(position)) {
    throw new Error(
      `${list ? `${list}: ` : ''}The list is incomplete: the service said that it has more entries, but not where they start`
    );
  }
  seen.add(position);
  return position;
};

/** The same for a list that ends with the page that gives no position */
export const nextListPositionIfAny = (
  position: string | null | undefined,
  seen: Set<string>,
  list: string
): string | undefined => (position ? nextListPosition(position, seen, list) : undefined);

/** Names a list for the error by the last fixed word of its path; the rest of a path can have IDs */
export const nameListByPath = (app: string, path: string): string =>
  `${app}, ${path
    .split('/')
    .filter((part) => part && part !== 'query')
    .pop()}`;
