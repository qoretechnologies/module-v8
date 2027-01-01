// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue } from '@qoretechnologies/ts-toolkit';
import { nextOffset, readChoices } from '../../../global/helpers/choice-list';

/**
 * Reads the choices of a list of Contentful, which takes the number of entries to skip and gives the number of all
 * @param readPage reads the page with this part of the query
 */
export const readContentfulChoices = <Item>(
  list: string,
  readPage: (page: { skip: number; limit: number }) => Promise<{ items: Item[]; total?: number }>,
  toChoice: (item: Item) => IQoreAllowedValue<string>,
  limit = 100
) => {
  const name = `Contentful, ${list}`;

  return readChoices(
    name,
    async (position) => {
      const skip = Number(position ?? 0);
      const { items, total } = await readPage({ skip, limit });

      return { items, next: nextOffset(skip, items, total, name) };
    },
    toChoice
  );
};
