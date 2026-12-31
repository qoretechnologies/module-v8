// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { DEFAULT_TRIGGER_LIST_LIMIT } from '../../../global/constants';
import { delay } from '../../../global/helpers';
import { getTriggerPoll } from '../../../global/helpers/trigger-checkpoint';
import { ZoomEndpointData, ZoomError } from '../constants';
import { ZOOM_ALLOWED_VALUES_FETCH_DELAY } from './constants';

/** The largest page that Zoom's listings take. */
export const ZOOM_MAX_PAGE_SIZE = 300;

/** The parts that the bodies of Zoom's listings have in common. */
type TZoomListing = {
  next_page_token?: string;
  message?: string;
};

/**
 * Lists the items that a polling trigger looks at.
 *
 * All pages are read, so that a new item is found wherever Zoom lists it; for a trigger that keeps polling, up to
 * `DEFAULT_TRIGGER_LIST_LIMIT` items, which is also its `listLimit`.
 *
 * @param options.path - the path of the listing.
 * @param options.object - the member of the body that holds the items.
 * @param options.label - what the items are called in an error.
 * @param options.token - the connection's access token.
 * @param options.params - the request's parameters, without those for paging.
 * @param options.requireList - whether a body that has a message instead of a list is an error also outside of a
 * single poll, where every body without a list is one.
 */
export const listZoomItemsForTrigger = async <ItemType>(options: {
  path: string;
  object: string;
  label: string;
  token: string;
  params?: Record<string, string>;
  requireList?: boolean;
}): Promise<ItemType[]> => {
  const { path, object, label, token, params, requireList } = options;
  const single = getTriggerPoll() !== undefined;
  const limit = single ? Infinity : DEFAULT_TRIGGER_LIST_LIMIT;
  const tokens = new Set<string>();
  const items: ItemType[] = [];
  let pageToken: string | undefined;

  do {
    const response = await QorusRequest.get<{ data: TZoomListing & Record<string, any> }>(
      {
        path,
        params: {
          page_size: ZOOM_MAX_PAGE_SIZE.toString(),
          ...params,
          ...(pageToken && { next_page_token: pageToken }),
        },
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      ZoomEndpointData
    );

    const body = response?.data;
    const page = body?.[object];

    if (Array.isArray(page)) {
      items.push(...page);
    } else {
      const message = typeof body?.message === 'string' && body.message;

      // say what Zoom said rather than report an empty feed: a single poll would store that nothing is there, and
      // the next one would report every item as new
      if (single || (requireList && message)) {
        throw new ZoomError(
          `Zoom did not list the ${label}: ${message || `the answer has no "${object}"`}`
        );
      }
    }

    pageToken = (items.length < limit && body?.next_page_token) || undefined;

    if (pageToken) {
      if (tokens.has(pageToken)) {
        throw new ZoomError(`Zoom listed the same page of the ${label} twice`);
      }

      tokens.add(pageToken);
      await delay(ZOOM_ALLOWED_VALUES_FETCH_DELAY);
    }
  } while (pageToken);

  return items.slice(0, limit);
};
