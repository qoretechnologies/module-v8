// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Gives the position of the next page of a list that is read page by page: only one that no earlier page gave.  Without
 * a new position the list cannot be completed, and a further request would get the same page again.
 */
export const nextListPosition = (
  position: string | null | undefined,
  seen: Set<string>
): string => {
  if (!position || seen.has(position)) {
    throw new Error(
      'The list is incomplete: the service said that it has more entries, but not where they start'
    );
  }
  seen.add(position);
  return position;
};
