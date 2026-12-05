// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { IOdooClient, TOdooDomain, TOdooSearchReadOptions } from '../client';
import { OdooError, OdooOptionError } from '../constants';

/** The definition of a field of an Odoo model, as fields_get() returns it */
export type TOdooFieldDefinition = {
  type: string;
  string?: string;
  relation?: string;
};

export type TOdooFieldDefinitions = Record<string, TOdooFieldDefinition>;

/** A record as the actions and triggers return it (see normalizeOdooRecord()) */
export type TOdooRecord = { id: number; name?: string; state?: string; [field: string]: any };

/** A reference to another record (a many2one field): its ID and its display name */
export type TOdooReference = { id: number; name: string };

const fieldDefinitions = new WeakMap<IOdooClient, Map<string, Promise<TOdooFieldDefinitions>>>();

/**
 * Returns the field definitions of a model, read once for each client
 *
 * The fields of a model differ between Odoo versions and with the installed apps (as `email_cc` of a lead, which
 * Odoo 20 removed), so that reading a field that the server does not have fails the whole request.
 */
export const getOdooFieldDefinitions = (
  client: IOdooClient,
  model: string
): Promise<TOdooFieldDefinitions> => {
  let models = fieldDefinitions.get(client);
  if (!models) {
    models = new Map();
    fieldDefinitions.set(client, models);
  }
  let definitions = models.get(model);
  if (!definitions) {
    definitions = client.getFields(model, ['type', 'string', 'relation']);
    models.set(model, definitions);
    // a failed request is not kept, so that the next call asks again
    definitions.catch(() => models?.delete(model));
  }
  return definitions;
};

/** Returns the fields of a list that a model has on the server, in the order of the list */
export const getOdooAvailableFields = (
  definitions: TOdooFieldDefinitions,
  fields: readonly string[]
): string[] => fields.filter((field) => field in definitions);

/**
 * Converts an Odoo date and time ("2026-12-04 17:41:22", always UTC) to ISO 8601 ("2026-12-04T17:41:22Z")
 *
 * A value that is not in Odoo's format is returned unchanged.
 */
export const getOdooIsoDateTime = (value: string): string =>
  /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value;

/**
 * Converts a date and time to Odoo's format ("2026-12-04 17:41:22", UTC)
 *
 * @throws OdooError when the value is not a date and time
 */
export const getOdooDateTime = (value: string | Date, option: string): string => {
  const normalized = typeof value === 'string' ? getOdooIsoDateTime(value.trim()) : value;
  const date = normalized instanceof Date ? normalized : new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    throw new OdooError(`the "${option}" option is not a date and time: ${JSON.stringify(value)}`);
  }
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

/**
 * Returns a record as the actions and triggers report it
 *
 * Odoo reports an empty value of any field other than a boolean as `false`; it is returned as null. A reference to
 * another record ([id, "name"]) is returned as { id, name }, and a date and time in ISO 8601 (UTC).
 */
export const normalizeOdooRecord = <T = TOdooRecord>(
  record: Record<string, any>,
  definitions: TOdooFieldDefinitions
): T => {
  const result: Record<string, any> = {};
  for (const [field, value] of Object.entries(record)) {
    const type = definitions[field]?.type;
    if (value === false && type !== 'boolean') {
      result[field] = null;
    } else if (type === 'many2one' && Array.isArray(value)) {
      result[field] = { id: value[0], name: value[1] ?? '' } satisfies TOdooReference;
    } else if (type === 'datetime' && typeof value === 'string') {
      result[field] = getOdooIsoDateTime(value);
    } else {
      result[field] = value;
    }
  }
  return result as T;
};

/** Reads records by ID with the fields of a list that the model has, and returns them normalized */
export const readOdooRecords = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  ids: number[],
  fields: readonly string[]
): Promise<T[]> => {
  if (!ids.length) {
    return [];
  }
  const definitions = await getOdooFieldDefinitions(client, model);
  const records = await client.read(model, ids, getOdooAvailableFields(definitions, fields));
  return records.map((record) => normalizeOdooRecord<T>(record, definitions));
};

/** Ensures a deterministic tie-breaker on `id` when paging across multiple requests */
const withDeterministicOrder = (order?: string): string => {
  if (!order || !order.trim()) {
    return 'id asc';
  }
  const hasId = order
    .split(',')
    .some((part) => part.trim().split(/\s+/)[0] === 'id');
  return hasId ? order : `${order}, id asc`;
};

export type TOdooPagedSearchOptions = TOdooSearchReadOptions & {
  fetchAll?: boolean;
};

/**
 * Searches raw records of a model, optionally paging through all matching records when `fetchAll` is true
 */
export const searchOdooRawPaged = async <T = any>(
  client: IOdooClient,
  model: string,
  domain: TOdooDomain,
  fields: readonly string[],
  options: TOdooPagedSearchOptions = {}
): Promise<T[]> => {
  const { fetchAll = false, limit = 50, offset = 0, order, context } = options;
  const fieldList = [...fields];
  if (!fetchAll) {
    return client.searchRead<T>(model, domain, fieldList, {
      limit,
      offset,
      ...(order ? { order } : {}),
      ...(context ? { context } : {}),
    });
  }

  const pagedOrder = withDeterministicOrder(order);
  const results: T[] = [];
  let currentOffset = offset;
  while (true) {
    const batch = await client.searchRead<T>(model, domain, fieldList, {
      limit,
      offset: currentOffset,
      order: pagedOrder,
      ...(context ? { context } : {}),
    });
    results.push(...batch);
    if (batch.length < limit) {
      break;
    }
    currentOffset += batch.length;
  }
  return results;
};

/**
 * Searches records with the fields of a list that the model has, normalized, optionally paging through all matching
 * records when `fetchAll` is true
 */
export const searchOdooRecordsPaged = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  domain: TOdooDomain,
  fields: readonly string[],
  options: TOdooPagedSearchOptions = {}
): Promise<T[]> => {
  const definitions = await getOdooFieldDefinitions(client, model);
  const availableFields = getOdooAvailableFields(definitions, fields);
  const records = await searchOdooRawPaged(client, model, domain, availableFields, options);
  return records.map((record) => normalizeOdooRecord<T>(record, definitions));
};

/** Searches records with the fields of a list that the model has, and returns them normalized */
export const searchOdooRecords = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  domain: TOdooDomain,
  fields: readonly string[],
  options: TOdooSearchReadOptions = {}
): Promise<T[]> => {
  const definitions = await getOdooFieldDefinitions(client, model);
  const records = await client.searchRead(
    model,
    domain,
    getOdooAvailableFields(definitions, fields),
    options
  );
  return records.map((record) => normalizeOdooRecord<T>(record, definitions));
};

/**
 * Reads one record by ID
 *
 * @param description how the record is named in the error, as "purchase order"
 *
 * @throws OdooError when there is no such record (or the user cannot see it)
 */
export const getOdooRecord = async <T = TOdooRecord>(
  client: IOdooClient,
  model: string,
  id: number,
  fields: readonly string[],
  description: string
): Promise<T> => {
  // search rather than read: reading a record that does not exist fails with a message about a missing record
  // that does not name it; an archived record (as a product that is no longer sold) is found as well
  const [record] = await searchOdooRecords<T>(client, model, [['id', '=', id]], fields, {
    limit: 1,
    context: { active_test: false },
  });
  if (!record) {
    throw new OdooError(
      `there is no ${description} with ID ${id} in Odoo, or the user cannot see it`
    );
  }
  return record;
};

/**
 * Returns the error that an action raises for a failure
 *
 * An option error keeps its code (CONNECTION-OPTION-ERROR) and message; any other error is reported with what the
 * action was doing.
 *
 * @param what what failed, as "confirm the purchase order"
 */
export const getOdooActionError = (what: string, error: unknown): Error => {
  if (error instanceof OdooOptionError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new OdooError(`Failed to ${what}: ${message}`);
};

/** Returns the ID of a reference to another record, as normalizeOdooRecord() returns it */
export const getOdooReferenceId = (value: unknown): number | undefined =>
  value && typeof value === 'object' && typeof (value as TOdooReference).id === 'number'
    ? (value as TOdooReference).id
    : undefined;

/**
 * Checks that the server has the fields of values to write to a model
 *
 * The fields differ between Odoo versions (as `email_cc` of a lead, which Odoo 20 removed); Odoo fails a write
 * with a field that it does not have with a message that does not name the option.
 *
 * @param options the option that sets each field, to name it in the error
 *
 * @throws OdooError naming the options whose fields the server does not have
 */
export const checkOdooWritableFields = async (
  client: IOdooClient,
  model: string,
  values: Record<string, unknown>,
  options: Record<string, string> = {}
): Promise<void> => {
  const definitions = await getOdooFieldDefinitions(client, model);
  const missing = Object.keys(values).filter((field) => !(field in definitions));
  if (missing.length) {
    const names = missing.map((field) => `"${options[field] ?? field}"`).join(', ');
    throw new OdooError(
      `this Odoo server has no ${missing.map((field) => `"${field}"`).join(', ')} field of ${model} (it ` +
        `depends on the version and the installed apps); leave the ${names} option${missing.length > 1 ? 's' : ''} ` +
        'empty'
    );
  }
};
