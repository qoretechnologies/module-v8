/**
 * Supabase Page Order
 *
 * The rows of a search are read in pages, by their place in the result.  PostgreSQL can give rows in another order for
 * each request if the order does not decide between all of them, so a row could come twice or be missing.
 *
 * Copyright 2026 Qore Technologies, s.r.o.
 */

import { requestTableDescription } from '../../../../global/helpers/table-description';
import { getSupabaseBaseUrl } from '../../base-url';
import { SupabaseError } from '../../constants';
import { findSupabaseTableFields, TSupabaseField } from '../get-table-fields';

/** PostgREST marks the columns of the primary key with this text in their description */
const KEY_MARK = '<pk/>';

/**
 * The order is part of the address, and servers refuse a long one: the columns after the key are left out if the order
 * gets longer than this, or the whole address longer than the second number
 */
const MAX_ORDER_LENGTH = 4000;
const MAX_ADDRESS_LENGTH = 7500;

/**
 * The types of PostgreSQL that have an order; a column of another type, such as json, xml or point, cannot be sorted,
 * and a type that is not known here is not used
 */
const SORTABLE_TYPES = new Set([
  'smallint',
  'integer',
  'bigint',
  'numeric',
  'real',
  'double precision',
  'money',
  'oid',
  'text',
  'character varying',
  'character',
  '"char"',
  'name',
  'citext',
  'extensions.citext',
  'boolean',
  'uuid',
  'bytea',
  'bit',
  'bit varying',
  'jsonb',
  'date',
  'time without time zone',
  'time with time zone',
  'interval',
  'timestamp without time zone',
  'timestamp with time zone',
  'inet',
  'cidr',
  'macaddr',
  'macaddr8',
]);

const isSortable = ({ format, isEnum }: TSupabaseField): boolean =>
  isEnum || SORTABLE_TYPES.has((format ?? '').replace(/(?:\[\])+$/, ''));

/** Returns the name of a column for the service: in double quotes if it has characters with a meaning in an order */
const getColumnTerm = (name: string): string =>
  /^[A-Za-z0-9_]+$/.test(name) ? name : `"${name.replace(/["\\]/g, '\\$&')}"`;

/**
 * Returns the columns that are added to the order of a search, so that the order decides between all rows
 *
 * The columns of the primary key come first, then all others that can be sorted.  With the key of a table in front, the
 * others decide nothing.  They are needed without a key, and for a view: the service marks the key of a table that the
 * view reads, but a view of more than one table can have several rows for a value of it.
 *
 * Nothing is added if the service refuses to describe the table, or does not describe it.  Another failure is given to
 * the caller, see requestTableDescription().
 *
 * @param asked the column that the search asks to sort by, if any
 * @param length the length of the address of the search without the added order
 */
export const getSupabasePageOrder = async (options: {
  token: string;
  projectId: string;
  tableName: string;
  asked?: string;
  length: number;
}): Promise<string[]> => {
  const { token, projectId, tableName, asked, length } = options;
  const description = await requestTableDescription(
    SupabaseError,
    `description of the table "${tableName}"`,
    getSupabaseBaseUrl(projectId),
    '/rest/v1/',
    { headers: { Accept: 'application/json', apikey: token, Authorization: `Bearer ${token}` } }
  );
  const fields: TSupabaseField[] =
    (description && findSupabaseTableFields(description, tableName)) ?? [];
  const isKey = (field: TSupabaseField) => !!field.description?.includes(KEY_MARK);
  const getTerms = (columns: TSupabaseField[]): string[] =>
    columns
      .map(({ name }) => getColumnTerm(name))
      .filter((name) => name !== asked && name !== getColumnTerm(asked ?? ''));

  const key = getTerms(fields.filter(isKey));
  const others = getTerms(fields.filter((field) => !isKey(field) && isSortable(field)));
  const maximum = Math.min(MAX_ORDER_LENGTH, MAX_ADDRESS_LENGTH - length);
  const getLength = (columns: string[]): number =>
    encodeURIComponent(columns.map((name) => `${name}.asc,`).join('')).length;

  while (others.length && getLength([...key, ...others]) > maximum) {
    others.pop();
  }
  return [...key, ...others];
};
