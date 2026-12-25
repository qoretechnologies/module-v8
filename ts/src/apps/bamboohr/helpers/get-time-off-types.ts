// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

/**
 * Time Off Types Helper
 *
 * Fetches and caches time off types from BambooHR.
 * Used for allowed values in time off related actions.
 *
 * @see https://documentation.bamboohr.com/reference/time-off-get-time-off-types
 */

import { IQoreAllowedValue } from '@qoretechnologies/ts-toolkit';
import { bambooHRClient } from '../client';
import { IBambooHRConnectionOptions, IBambooHRTimeOffType } from '../types';
import { BambooHRConnectionCache } from './connection-cache';

// Cache for the time off types of each connection
const timeOffTypesCache = new BambooHRConnectionCache<IBambooHRTimeOffType[]>();

/**
 * Clear the time off types cache. Useful for testing.
 */
export const clearTimeOffTypesCache = (): void => {
  timeOffTypesCache.clear();
};

/**
 * Get time off types from BambooHR.
 * Results are cached for 5 minutes.
 */
export const getTimeOffTypes = async (
  connectionOptions: IBambooHRConnectionOptions
): Promise<IBambooHRTimeOffType[]> =>
  timeOffTypesCache.get(connectionOptions, async () => {
    const response = await bambooHRClient.get<{ timeOffTypes: IBambooHRTimeOffType[] }>(
      'meta/time_off/types',
      {
        token: connectionOptions.token,
        connectionOptions: { company_domain: connectionOptions.company_domain },
      }
    );

    return response?.timeOffTypes || [];
  });

/**
 * Get time off types as allowed values for action options.
 */
export const getTimeOffTypesAllowedValues = async (
  context: Record<string, unknown>
): Promise<IQoreAllowedValue<string>[]> => {
  const connOpts = context?.conn_opts as IBambooHRConnectionOptions | undefined;

  if (!connOpts?.token || !connOpts?.company_domain) {
    return [];
  }

  const types = await getTimeOffTypes(connOpts);

  return types.map((type) => ({
    value: type.id,
    display_name: type.name,
  }));
};

/**
 * Get time off request statuses as allowed values.
 */
export const getTimeOffStatusAllowedValues = (): IQoreAllowedValue<string>[] => [
  { value: 'approved', display_name: 'Approved' },
  { value: 'denied', display_name: 'Denied' },
  { value: 'requested', display_name: 'Requested' },
  { value: 'canceled', display_name: 'Canceled' },
  { value: 'superceded', display_name: 'Superceded' },
];
