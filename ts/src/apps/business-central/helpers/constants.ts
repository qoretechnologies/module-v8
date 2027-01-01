// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue, QorusRequest } from '@qoretechnologies/ts-toolkit';
import { delay } from '../../../global/helpers';
import { apiPath, pathNames } from '../../../global/helpers/path-id';
import { BUSINESS_CENTRAL_APP_NAME, BusinessCentralError } from '../constants';

export const BUSINESS_CENTRAL_ALLOWED_VALUES_TIMEOUT = 60_000;
export const BUSINESS_CENTRAL_ALLOWED_VALUES_FETCH_DELAY = 100;

/** An object as a part of an address: its name, or a path of names such as "companies(<ID>)/customers" */
export const getObjectPath = (object: unknown) => pathNames(object, 'object', BusinessCentralError);

export type TFetchBusinessCentralAllowedValuesOptions<ItemType = unknown> = {
  token: string;
  dynamics_env: string;
  object: string;
  limit?: number;
  maxResults?: number;
  orderBy?: string;
  sortOrder?: 'asc' | 'desc';
  fields?: string[];
  filter?: {
    field: string;
    operator: string;
    value: string | number | boolean;
  };
  mapItemToAllowedValue: (item: ItemType) => IQoreAllowedValue<any>;
};

type TBusinessCentralResponse<ItemType = unknown> = {
  '@odata.context': string;
  value: ItemType[];
};

export const fetchBusinessCentralAllowedValues = async <ItemType = unknown>(
  options: TFetchBusinessCentralAllowedValuesOptions<ItemType>
): Promise<IQoreAllowedValue<any>[]> => {
  const items = await fetchBusinessCentralRecords<ItemType>(options);

  return items.map(options.mapItemToAllowedValue);
};

export const fetchBusinessCentralRecords = async <ItemType = unknown>(
  options: Omit<TFetchBusinessCentralAllowedValuesOptions<ItemType>, 'mapItemToAllowedValue'>
): Promise<ItemType[]> => {
  const { object, token, dynamics_env } = options;

  const items: ItemType[] = [];
  const startTime = Date.now();
  const maxResults = options.maxResults || 1000;
  const limit = options.limit || 500;
  let offset = 0;
  let hasMore = true;

  do {
    if (Date.now() - startTime >= BUSINESS_CENTRAL_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Business Central allowed values for ${object}`);
    }

    if (items.length >= maxResults) {
      break;
    }

    // without an object, the service lists the objects
    const path = object
      ? apiPath`/v2.0/${dynamics_env}/api/v2.0/${getObjectPath(object)}`
      : apiPath`/v2.0/${dynamics_env}/api/v2.0/`;

    const params: Record<string, string> = {
      $top: limit.toString(),
      $skip: offset.toString(),
    };

    if (options.fields && options.fields.length > 0) {
      params['$select'] = options.fields.join(',');
    }

    if (options.filter) {
      // a quote in the text is written twice
      const value = `${options.filter.value}`.replace(/'/g, "''");
      params.$filter = `${options.filter.field} ${options.filter.operator} '${value}'`;
    }

    if (options.orderBy) {
      params.$orderby = `${options.orderBy} ${options.sortOrder || 'asc'}`;
    }

    const response = await QorusRequest.get<{ data: TBusinessCentralResponse<ItemType> }>(
      {
        path,
        params,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      },
      {
        url: 'https://api.businesscentral.dynamics.com',
        endpointId: BUSINESS_CENTRAL_APP_NAME,
      }
    );
    if (Date.now() - startTime >= BUSINESS_CENTRAL_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Business Central allowed values for ${object}`);
    }

    const data = response?.data?.value || [];

    items.push(...data);

    hasMore = data.length === limit;
    offset += limit;

    if (hasMore) {
      await delay(BUSINESS_CENTRAL_ALLOWED_VALUES_FETCH_DELAY);
    }
  } while (hasMore);

  return items;
};
