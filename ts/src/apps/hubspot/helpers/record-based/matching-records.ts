// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { QorusRequest } from '@qoretechnologies/ts-toolkit';
import { nextListPositionIfAny } from '../../../../global/helpers/list-position';
import { apiPath } from '../../../../global/helpers/path-id';
import { HUBSPOT_APP_NAME, HubspotError } from '../../constants';
import { buildHubspotFilter } from './apply-where-condition';

type THubspotSearchResponse = {
  data: {
    results: Array<{
      id: string;
      properties: Record<string, any>;
    }>;
    paging?: {
      next?: {
        after: string;
      };
    };
  };
};

/**
 * Gives the ID of every record that matches the filter, for an update or a delete.  A list that cannot be read to its
 * end is an error, so nothing is changed then.
 */
export const getMatchingHubspotRecordIds = async (options: {
  token: string;
  objectId: string;
  filterGroups: ReturnType<typeof buildHubspotFilter>;
}): Promise<string[]> => {
  const { token, objectId, filterGroups } = options;
  // a record can come again if the list changes between two pages
  const recordIds = new Set<string>();
  const seen = new Set<string>();
  let after: string | undefined;

  do {
    const response = await QorusRequest.post<THubspotSearchResponse>(
      {
        path: apiPath`/crm/v3/objects/${objectId}/search`,
        headers: {
          Authorization: `Bearer ${token}`,
        },
        data: {
          limit: 100,
          properties: ['hs_object_id'],
          ...(filterGroups.length > 0 && { filterGroups }),
          ...(after && { after }),
        },
      },
      {
        endpointId: HUBSPOT_APP_NAME,
        url: 'https://api.hubapi.com',
      }
    );

    const results = response?.data?.results;

    if (!Array.isArray(results)) {
      throw new HubspotError('The answer has no list of records');
    }

    results.forEach(({ id }) => recordIds.add(id));
    after = nextListPositionIfAny(response?.data?.paging?.next?.after, seen, 'HubSpot, records');
  } while (after);

  return [...recordIds];
};
