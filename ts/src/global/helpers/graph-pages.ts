// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { Client, PageCollection } from '@microsoft/microsoft-graph-client';
import { nextListPositionIfAny } from './list-position';

/**
 * Reads the page after this one of a Microsoft Graph list; only an answer without the address of a next page ends the
 * list, as a page in its middle can have no entries.
 * @param seen the addresses of the list's earlier pages
 * @param list the app and the list, for the error
 */
export const readNextGraphPage = async (
  client: Client,
  page: PageCollection,
  seen: Set<string>,
  list: string
): Promise<PageCollection | undefined> => {
  const next = nextListPositionIfAny(page['@odata.nextLink'], seen, list, page.value?.length ?? 0);

  return next ? client.api(next).get() : undefined;
};
