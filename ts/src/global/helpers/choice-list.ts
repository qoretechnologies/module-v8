// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue } from '@qoretechnologies/ts-toolkit';
import { nextListPositionIfAny } from './list-position';

/** A list of choices that is read page by page has at most this many entries */
export const MAX_CHOICES = 1000;

export interface IChoicePage<Item> {
  items?: Item[] | null;
  /** the position of the next page; none with the last page.  A page without entries can have one, too */
  next?: string | null;
}

/**
 * Reads the pages of a list and gives its entries as choices, at most the first MAX_CHOICES.  A value that comes again,
 * because the list changed between two pages, is given once.
 * @param list the app and the list, for the error if the service does not say where the list goes on
 * @param readPage reads the page at a position; the first one has none
 */
export const readChoices = async <Item, Value>(
  list: string,
  readPage: (position?: string) => Promise<IChoicePage<Item>>,
  toChoice: (item: Item) => IQoreAllowedValue<Value>
): Promise<IQoreAllowedValue<Value>[]> => {
  const choices = new Map<unknown, IQoreAllowedValue<Value>>();
  const seen = new Set<string>();
  let position: string | undefined;

  do {
    const { items, next } = await readPage(position);
    const before = choices.size;
    for (const item of items ?? []) {
      const choice = toChoice(item);
      if (!choices.has(choice.value)) {
        choices.set(choice.value, choice);
      }
      if (choices.size === MAX_CHOICES) {
        return [...choices.values()];
      }
    }
    position = nextListPositionIfAny(next, seen, list, choices.size - before);
  } while (position);

  return [...choices.values()];
};

/**
 * The position of the next page for a service that takes the number of entries to skip: none after a page without
 * entries, or when all entries are read
 */
export const nextOffset = (
  offset: number,
  items: unknown[] | null | undefined,
  total: number | undefined
): string | undefined => {
  const next = offset + (items?.length ?? 0);

  return next > offset && (total === undefined || next < total) ? String(next) : undefined;
};
