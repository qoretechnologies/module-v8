// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue, QorusRequest } from '@qoretechnologies/ts-toolkit';
import { get } from 'lodash';
import { delay } from '../../../global/helpers';
import { Debugger } from '../../../utils/Debugger';
import { CALENDLY_APP_NAME } from '../constants';

export const CALENDLY_ALLOWED_VALUES_TIMEOUT = 60_000;
export const CALENDLY_ALLOWED_VALUES_FETCH_DELAY = 300;

const CALENDLY_API_URL = 'https://api.calendly.com';

/** The fields that the example events of all invitee triggers have in common */
export const CALENDLY_EXAMPLE_INVITEE = {
  cancel_url: 'https://calendly.com/cancellations/EXAMPLE-INVITEE',
  created_at: '2026-01-01T09:00:00.000000Z',
  email: 'invitee@example.com',
  event: `${CALENDLY_API_URL}/scheduled_events/EXAMPLE-EVENT`,
  first_name: 'Example',
  invitee_scheduled_by: `${CALENDLY_API_URL}/users/EXAMPLE-USER`,
  last_name: 'Invitee',
  name: 'Example Invitee',
  new_invitee: `${CALENDLY_API_URL}/scheduled_events/EXAMPLE-EVENT/invitees/EXAMPLE-NEW-INVITEE`,
  old_invitee: `${CALENDLY_API_URL}/scheduled_events/EXAMPLE-EVENT/invitees/EXAMPLE-OLD-INVITEE`,
  questions_and_answers: [{ answer: 'Example answer', position: 0, question: 'Example question' }],
  reschedule_url: 'https://calendly.com/reschedulings/EXAMPLE-INVITEE',
  rescheduled: false,
  routing_form_submission: `${CALENDLY_API_URL}/routing_form_submissions/EXAMPLE-SUBMISSION`,
  scheduled_event: {
    created_at: '2026-01-01T09:00:00.000000Z',
    end_time: '2026-01-02T09:30:00.000000Z',
    event_guests: [
      {
        email: 'guest@example.com',
        created_at: '2026-01-01T09:00:00.000000Z',
        updated_at: '2026-01-01T09:00:00.000000Z',
      },
    ],
    event_memberships: [
      {
        user: `${CALENDLY_API_URL}/users/EXAMPLE-USER`,
        user_email: 'user@example.com',
        user_name: 'Example User',
      },
    ],
    event_type: `${CALENDLY_API_URL}/event_types/EXAMPLE-EVENT-TYPE`,
    invitees_counter: { total: 1, active: 1, limit: 1 },
    location: { location: 'Example location', type: 'physical' },
    meeting_notes_html: '<p>Example notes</p>',
    meeting_notes_plain: 'Example notes',
    name: 'Example meeting',
    start_time: '2026-01-02T09:00:00.000000Z',
    status: 'active',
    updated_at: '2026-01-01T09:00:00.000000Z',
    uri: `${CALENDLY_API_URL}/scheduled_events/EXAMPLE-EVENT`,
  },
  scheduling_method: 'instant_book',
  status: 'active',
  text_reminder_number: '+1 555-0100',
  timezone: 'Europe/Prague',
  tracking: {
    utm_campaign: 'example-campaign',
    utm_source: 'example-source',
    utm_medium: 'example-medium',
    utm_content: 'example-content',
    utm_term: 'example-term',
    salesforce_uuid: 'example-salesforce-uuid',
  },
  updated_at: '2026-01-01T09:00:00.000000Z',
  uri: `${CALENDLY_API_URL}/scheduled_events/EXAMPLE-EVENT/invitees/EXAMPLE-INVITEE`,
};

export type TFetchCalendlyAllowedValuesOptions<ItemType = unknown> = {
  token: string;
  object?: string;
  path: string;
  limit?: number;
  maxResults?: number;
  params?: Record<string, string>;
  method?: 'GET' | 'POST';
  body?: Record<string, any>;
  mapItemToAllowedValue: (item: ItemType) => IQoreAllowedValue<any>;
};

type TObjectsResponse<ItemType = unknown, ResponseKey extends string = string> = {
  [key in ResponseKey]: ItemType[];
} & {
  pagination: {
    count: number;
    next_page?: string;
    previous_page?: string;
    next_page_token?: string;
    previous_page_token?: string;
  };
};

export const fetchCalendlyAllowedValues = async <
  ItemType = unknown,
  ResponseKey extends string = 'collection',
>(
  options: TFetchCalendlyAllowedValuesOptions<ItemType>
): Promise<IQoreAllowedValue<any>[]> => {
  const items = await fetchCalendlyRecords<ItemType, ResponseKey>(options);

  return items.map(options.mapItemToAllowedValue);
};

export const fetchCalendlyRecords = async <
  ItemType = unknown,
  ResponseKey extends string = 'collection',
>(
  options: Omit<TFetchCalendlyAllowedValuesOptions<ItemType>, 'mapItemToAllowedValue'>
): Promise<ItemType[]> => {
  const { token, object = 'collection', method = 'GET', body } = options;
  const items: ItemType[] = [];
  let next: string | undefined = undefined;
  let pageToken: string | undefined;
  let nextParams: Record<string, string> = {};
  const startTime = Date.now();
  const maxResults = options.maxResults || 200;
  const count = options.limit?.toString() || '100';
  let path = `/${options.path}`;

  do {
    if (Date.now() - startTime >= CALENDLY_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Calendly allowed values for ${path}`);
    }

    if (items.length >= maxResults) {
      break;
    }

    let response: { data?: TObjectsResponse<ItemType, ResponseKey> } = {};

    if (method === 'GET') {
      response =
        (await QorusRequest.get<{
          data: TObjectsResponse<ItemType, ResponseKey>;
        }>(
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            params: {
              count,
              ...options.params,
              ...nextParams,
              ...(pageToken && { page_token: pageToken }),
            },
            path,
          },
          {
            url: CALENDLY_API_URL,
            endpointId: CALENDLY_APP_NAME,
          }
        )) || {};
    } else {
      response =
        (await QorusRequest.post<{
          data: TObjectsResponse<ItemType, ResponseKey>;
        }>(
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            path,
            ...(body && { data: body }),
          },
          {
            url: CALENDLY_API_URL,
            endpointId: CALENDLY_APP_NAME,
          }
        )) || {};
    }
    if (Date.now() - startTime >= CALENDLY_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Calendly allowed values for ${path}`);
    }

    const responseData = response.data;

    if (!responseData) {
      Debugger.log(`No data found for Calendly records for ${path}`);
      break;
    }

    const objectData = responseData[object as ResponseKey];

    if (!objectData?.length) {
      break;
    }

    next = responseData?.pagination?.next_page || undefined;
    pageToken = responseData?.pagination?.next_page_token || undefined;

    items.push(...objectData);

    if (next) {
      const url = new URL(next);
      path = url.pathname;
      nextParams = Object.fromEntries(url.searchParams);
    } else {
      nextParams = {};
    }
    if (next || pageToken) {
      await delay(CALENDLY_ALLOWED_VALUES_FETCH_DELAY);
    }
  } while (next || pageToken);

  return items.slice(0, maxResults);
};

export const fetchCalendlyData = async <ItemType = unknown, ResponseKey extends string = ''>(
  options: Omit<TFetchCalendlyAllowedValuesOptions<ItemType>, 'mapItemToAllowedValue'>
): Promise<ItemType> => {
  const { token, object = '', params, method = 'GET', body } = options;
  const path = `/${options.path}`;

  try {
    let response: { data?: TObjectsResponse<ItemType, ResponseKey> } = {};

    if (method === 'GET') {
      response =
        (await QorusRequest.get<{
          data: TObjectsResponse<ItemType, ResponseKey>;
        }>(
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            ...(params && { params }),
            path,
          },
          {
            url: CALENDLY_API_URL,
            endpointId: CALENDLY_APP_NAME,
          }
        )) || {};
    } else {
      response =
        (await QorusRequest.post<{
          data: TObjectsResponse<ItemType, ResponseKey>;
        }>(
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            ...(params && { params }),
            ...(body && { data: body }),
            path,
          },
          {
            url: CALENDLY_API_URL,
            endpointId: CALENDLY_APP_NAME,
          }
        )) || {};
    }

    const responseData = response?.data;

    if (!responseData) {
      throw new Error(`No data found for Calendly records for ${path}`);
    }

    return object
      ? (get(responseData, object as ResponseKey) as ItemType)
      : (responseData as ItemType);
  } catch (error) {
    throw new Error(`Error fetching Calendly records for ${path}: ${error}`);
  }
};
