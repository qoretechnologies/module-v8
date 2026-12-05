// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue, QorusRequest } from '@qoretechnologies/ts-toolkit';
import { delay } from '../../../global/helpers';
import {
  buildMagentoAuthHeader,
  formatMagentoAuthError,
  TMagentoRequestAuth,
} from './auth';

export const MAGENTO_ALLOWED_VALUES_FETCH_DELAY = 300;
export const MAGENTO_ALLOWED_VALUES_TIMEOUT = 10_000;

export type TFetchMagentoDataOptions = {
  url: string;
  token?: string;
  auth?: TMagentoRequestAuth;
  limit?: number;
  offset?: number;
  path: string;
  params?: Record<string, string>;
};

export type TfetchMagentoAllowedValuesOptions<ItemType = unknown, AllowedValueType = string> = {
  token?: string;
  auth?: TMagentoRequestAuth;
  url: string;
  path: string;
  params?: Record<string, string>;
  mapItemToAllowedValue: (item: ItemType) => IQoreAllowedValue<AllowedValueType>;
};

export type TfetchMagentoObjectFieldsAllowedValuesOptions = {
  token?: string;
  auth?: TMagentoRequestAuth;
  url: string;
  path: string;
  params?: Record<string, string>;
};

export type TMagentoData<ItemType = unknown> = {
  items: ItemType[];
  total_count: number;
  search_criteria: {
    current_page: number;
    page_size: number;
  };
};

/**
 * fetch Magento data
 */
export const fetchMagentoData = async <ItemType = unknown>(
  options: TFetchMagentoDataOptions
): Promise<{ data: ItemType[]; hasMore: boolean }> => {
  const auth: TMagentoRequestAuth | undefined =
    options.auth ??
    (options.token ? { mode: 'integration_token', token: options.token } : undefined);
  if (!auth) {
    throw new Error('Failed to fetch data from Magento: authentication credentials are required');
  }

  try {
    const { limit = 100, offset = 0, path, url } = options;
    const normalizedUrl = url.replace(/\/+$/, '');
    const page = Math.floor(offset / limit) + 1;
    const requestPath = `/rest${path}`;
    const params: Record<string, string> = {
      'searchCriteria[pageSize]': limit.toString(),
      'searchCriteria[currentPage]': page.toString(),
      ...(options.params || {}),
    };
    const authorization = buildMagentoAuthHeader(
      auth,
      'GET',
      `${normalizedUrl}${requestPath}`,
      params
    );

    const response = await QorusRequest.get<{ data: TMagentoData<ItemType> }>(
      {
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/json',
        },
        path: requestPath,
        params,
      },
      { endpointId: 'Magento', url: normalizedUrl }
    );

    const responseData = response?.data;

    if (!responseData?.items) {
      throw new Error('Failed to fetch data from Magento: No data returned');
    }

    const totalItems = responseData.total_count;
    const currentItems = offset + responseData.items.length;

    return {
      data: responseData.items,
      hasMore: currentItems < totalItems,
    };
  } catch (error) {
    throw formatMagentoAuthError(error, auth.mode);
  }
};

/**
 * Fetch Magento allowed values
 */
export const fetchMagentoAllowedValues = async <ItemType = unknown, AllowedValueType = string>(
  options: TfetchMagentoAllowedValuesOptions<ItemType, AllowedValueType>
): Promise<IQoreAllowedValue<AllowedValueType>[]> => {
  const allowedValues: IQoreAllowedValue<AllowedValueType>[] = [];
  const startTime = Date.now();
  let offset = 0;
  const limit = 500;

  let hasMore = true;

  while (hasMore) {
    if (Date.now() - startTime >= MAGENTO_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Magento allowed values`);
    }

    const { data, hasMore: more } = await fetchMagentoData({
      path: options.path,
      token: options.token,
      auth: options.auth,
      params: options.params,
      url: options.url,
      limit,
      offset,
    });
    if (Date.now() - startTime >= MAGENTO_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Magento allowed values`);
    }

    allowedValues.push(...data.map(options.mapItemToAllowedValue));

    hasMore = more;
    offset += data.length;

    if (hasMore) {
      await delay(MAGENTO_ALLOWED_VALUES_FETCH_DELAY);
    }
  }
  return allowedValues;
};

export const fetchMagentoObjectFieldsAllowedValues = async (
  options: TfetchMagentoObjectFieldsAllowedValuesOptions
): Promise<IQoreAllowedValue<string>[]> => {
  const allowedValues: IQoreAllowedValue<string>[] = [];

  const { data } = await fetchMagentoData<Record<string, any>>({
    path: options.path,
    token: options.token,
    auth: options.auth,
    params: options.params,
    url: options.url,
    limit: 1,
  });

  if (!data.length) {
    throw new Error('No data returned from Magento');
  }

  const item = data[0];

  Object.entries(item).forEach(([key, value]) => {
    if (typeof value === 'object') return;

    allowedValues.push({
      value: key,
      display_name: key,
      short_desc: `Example value: ${value}`,
    });
  });

  return allowedValues;
};
