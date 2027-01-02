// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue, QorusRequest } from '@qoretechnologies/ts-toolkit';
import axios from 'axios';
import { get } from 'lodash';
import { delay } from '../../../global/helpers';
import { Debugger } from '../../../utils/Debugger';
import { ZOHO_CRM_API_VERSION, ZOHO_CRM_APP_NAME } from '../constants';
import { nextListPosition } from '../../../global/helpers/list-position';
import { sendWrite } from '../../../global/helpers/send-write';

export const ZOHO_CRM_ALLOWED_VALUES_TIMEOUT = 60_000;
export const ZOHO_CRM_ALLOWED_VALUES_FETCH_DELAY = 300;
const ZOHO_CRM_PER_PAGE = 200;

type QorusResponse<T> = {
  data: T;
};

export type TZohoCrmRequestOptions = {
  token: string;
  object?: string;
  path: string;
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  params?: Record<string, string>;
  body?: Record<string, any>;
  headers?: Record<string, string>;
};

type TPaginatedResponse<ItemType = unknown> =
  | ({
      [key: string]: ItemType[] | any;
    } & {
      info: {
        count: number;
        page: number;
        per_page: number;
        more_records: boolean;
        next_page_token?: string;
      };
    })
  | ItemType[]
  | any[];

type TZohoCrmPaginatedOptions = TZohoCrmRequestOptions & {
  limit?: number;
  maxResults?: number;
  fetchDelay?: number;
  timeout?: number;
};

type TZohoCrmAllowedValuesOptions<ItemType = unknown> = TZohoCrmPaginatedOptions & {
  mapItemToAllowedValue: (item: ItemType) => IQoreAllowedValue<any>;
  filterItems?: (item: ItemType) => boolean;
};

const formatPath = (path: string): string => {
  let clean = path.trim().replace(/^\/+/, '');

  if (!clean.startsWith('crm/')) {
    clean = `crm/${ZOHO_CRM_API_VERSION}/${clean}`;
  }

  return `/${clean}`;
};

/**
 * Sends a request that writes itself, so that the status of the answer is known: the library's error loses it.  See
 * sendWrite(): a server error or no answer throws UnconfirmedRequestError, any other answer is given with its status.
 */
export const sendZohoCrmWrite = (options: {
  token: string;
  url: string;
  path: string;
  body: unknown;
}) =>
  sendWrite(`${options.url}${formatPath(options.path)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${options.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(options.body),
  });

export const zohoCrmApiClient = async <ResponseType = unknown>(
  options: TZohoCrmRequestOptions
): Promise<ResponseType> => {
  const { token, path, object, method = 'GET', url, body, params } = options;

  const formattedPath = formatPath(path);

  const endpointData = {
    url,
    endpointId: ZOHO_CRM_APP_NAME,
  };

  try {
    let response: QorusResponse<ResponseType> | undefined;

    const requestConfig = {
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers && { ...options.headers }),
      },
      path: formattedPath,
      ...(params && { params }),
      ...(body && { data: body }),
    };

    switch (method) {
      case 'GET':
        response = await QorusRequest.get<QorusResponse<ResponseType>>(requestConfig, endpointData);
        break;
      case 'POST':
        response = await QorusRequest.post<QorusResponse<ResponseType>>(
          requestConfig,
          endpointData
        );
        break;
      case 'PUT':
        response = await QorusRequest.put<QorusResponse<ResponseType>>(requestConfig, endpointData);
        break;
      case 'PATCH': {
        const responseData = await axios.patch<QorusResponse<ResponseType>>(
          `${endpointData.url}${requestConfig.path}`,
          requestConfig.data,
          {
            headers: requestConfig.headers,
            params: requestConfig.params,
          }
        );

        response = { data: responseData.data as ResponseType };

        break;
      }

      case 'DELETE':
        response = await QorusRequest.deleteReq<QorusResponse<ResponseType>>(
          requestConfig,
          endpointData
        );
        break;
    }

    if (!response?.data) {
      throw new Error(`No data received from ZohoCRM API for ${path}`);
    }

    if (object) {
      return get(response.data, object) as ResponseType;
    }

    return response.data;
  } catch (error) {
    Debugger.log(`Error calling ZohoCRM API for ${endpointData.url}${formattedPath}`, error);
    throw error;
  }
};

export const fetchZohoCrmPaginatedRecords = async <
  ResponseType extends TPaginatedResponse<ItemType> = TPaginatedResponse,
  ItemType = unknown,
>(
  options: TZohoCrmPaginatedOptions
): Promise<ItemType[]> => {
  const {
    token,
    object = 'results',
    method = 'GET',
    url,
    body,
    path,
    maxResults = 500,
    fetchDelay = ZOHO_CRM_ALLOWED_VALUES_FETCH_DELAY,
    timeout = ZOHO_CRM_ALLOWED_VALUES_TIMEOUT,
  } = options;

  const items: ItemType[] = [];
  const startTime = Date.now();
  const seen = new Set<string>();

  let page_token: string | undefined;
  let moreRecords = true;

  do {
    if (Date.now() - startTime >= timeout) {
      throw new Error(`Timeout fetching ZohoCRM records for ${options.path}`);
    }

    const response: ResponseType = await zohoCrmApiClient<ResponseType>({
      token,
      path,
      url,
      method,
      params: {
        per_page: String(ZOHO_CRM_PER_PAGE),
        ...(page_token && { page_token }),
        ...options.params,
      },
      body,
    });
    if (Date.now() - startTime >= timeout) {
      throw new Error(`Timeout fetching ZohoCRM records for ${options.path}`);
    }

    if (Array.isArray(response)) {
      if (!response.length) break;
      items.push(...response);
      break;
    } else {
      const objectData = get(response, object) as ItemType[] | undefined;
      items.push(...(objectData ?? []));
      moreRecords = response?.info?.more_records ?? false;
      if (items.length < maxResults && moreRecords) {
        await delay(fetchDelay);
        page_token = nextListPosition(
          response?.info?.next_page_token,
          seen,
          `Zoho CRM, ${object}`,
          objectData?.length ?? 0
        );
      }
    }
  } while (items.length < maxResults && moreRecords);

  return items;
};

export const fetchZohoCrmAllowedValues = async <ItemType = unknown>(
  options: TZohoCrmAllowedValuesOptions<ItemType>
): Promise<IQoreAllowedValue<any>[]> => {
  const items = await fetchZohoCrmPaginatedRecords<TPaginatedResponse<ItemType>, ItemType>(options);

  const filteredItems = options.filterItems ? items.filter(options.filterItems) : items;

  return filteredItems.map(options.mapItemToAllowedValue);
};
