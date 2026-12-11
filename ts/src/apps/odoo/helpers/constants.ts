// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IQoreAllowedValue } from '@qoretechnologies/ts-toolkit';
import { OdooError } from '../constants';
import { createOdooClient, TOdooConnection } from '../client';
import { delay } from '../../../global/helpers';
import { getOdooAvailableFields, getOdooFieldDefinitions } from './records';

export { createOdooClient } from '../client';
export type { IOdooClient, TOdooConnection } from '../client';

const ODOO_CONNECTION_FIELDS = [
  'subdomain',
  'base_url',
  'database',
  'username',
  'password',
  'api_key',
] as const satisfies readonly (keyof TOdooConnection)[];

/**
 * Returns the Odoo connection options of an action, trigger or allowed-values context
 *
 * Which options are needed depends on the server and the login (see TOdooConnection); createOdooClient() checks
 * them, so that every caller reports a missing or invalid option the same way.
 *
 * @throws OdooError when there is no context
 */
export const getOdooConnection = (
  context: { conn_opts?: Record<string, any> } | undefined
): TOdooConnection => {
  if (!context) {
    throw new OdooError('No context provided');
  }
  const connection: TOdooConnection = {};
  for (const field of ODOO_CONNECTION_FIELDS) {
    const value = context.conn_opts?.[field];
    if (typeof value === 'string' && value !== '') {
      connection[field] = value;
    }
  }
  return connection;
};

export const ODOO_ALLOWED_VALUES_TIMEOUT = 60_000;
export const ODOO_ALLOWED_VALUES_FETCH_DELAY = 100;

export type TFetchOdooAllowedValuesOptions<ItemType = unknown> = TOdooConnection & {
  model: string;
  limit?: number;
  maxResults?: number;
  fields?: string[];
  filter?: Record<string, any> | unknown[];
  /** the order of the records, as "id desc" for the most recent first */
  order?: string;
  mapItemToAllowedValue: (item: ItemType) => IQoreAllowedValue<any>;
};

export const fetchOdooAllowedValues = async <ItemType = unknown>(
  options: TFetchOdooAllowedValuesOptions<ItemType>
): Promise<IQoreAllowedValue<any>[]> => {
  const items = await fetchOdooRecords<ItemType>(options);

  return items.map(options.mapItemToAllowedValue);
};

export const fetchOdooRecords = async <ItemType = unknown>(
  options: Omit<TFetchOdooAllowedValuesOptions<ItemType>, 'mapItemToAllowedValue'>
): Promise<ItemType[]> => {
  const { model, fields } = options;

  const items: ItemType[] = [];
  const startTime = Date.now();
  const filter = options.filter || {};
  const maxResults = options.maxResults || 1000;
  const limit = options.limit || 500;
  let offset = 0;
  let hasMore = true;

  const client = await createOdooClient(options);
  // only the fields that the server has, which differ between Odoo versions (as "role" of a user, which Odoo 17
  // does not have): Odoo fails a request for a field that it does not have
  const available = fields?.length
    ? getOdooAvailableFields(await getOdooFieldDefinitions(client, model), fields)
    : [];

  do {
    if (Date.now() - startTime >= ODOO_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Odoo allowed values for ${model}`);
    }

    if (items.length >= maxResults) {
      break;
    }

    const data: ItemType[] = await client.searchRead(model, filter, available, {
      limit,
      offset,
      ...(options.order ? { order: options.order } : {}),
    });
    if (Date.now() - startTime >= ODOO_ALLOWED_VALUES_TIMEOUT) {
      throw new Error(`Timeout fetching Odoo allowed values for ${model}`);
    }

    items.push(...data);

    hasMore = data.length === limit;
    offset += limit;

    if (hasMore) {
      await delay(ODOO_ALLOWED_VALUES_FETCH_DELAY);
    }
  } while (hasMore);

  return items;
};
