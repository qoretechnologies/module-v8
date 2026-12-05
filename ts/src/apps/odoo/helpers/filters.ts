// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreAppActionOption } from '@qoretechnologies/ts-toolkit';
import { IOdooClient } from '../client';
import { OdooError } from '../constants';
import { getOdooDateTime, getOdooFieldDefinitions } from './records';

export const ODOO_FILTER_OPERATORS = [
  '=',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  'like',
  'ilike',
  'in',
  'not in',
] as const;

export type TOdooFilterOperator = (typeof ODOO_FILTER_OPERATORS)[number];

export const ODOO_FILTER_OPERATOR_ALLOWED_VALUES = [
  { value: '=', display_name: 'Equals' },
  { value: '!=', display_name: 'Not equals' },
  { value: '<', display_name: 'Less than' },
  { value: '<=', display_name: 'Less than or equal' },
  { value: '>', display_name: 'Greater than' },
  { value: '>=', display_name: 'Greater than or equal' },
  { value: 'like', display_name: 'Contains' },
  { value: 'ilike', display_name: 'Contains (case-insensitive)' },
  { value: 'in', display_name: 'In list' },
  { value: 'not in', display_name: 'Not in list' },
];

export type TOdooFilterCondition = {
  field: string;
  searchType?: string;
  value: unknown;
};

export const ODOO_INCLUDE_ARCHIVED_OPTION = {
  type: 'bool',
  required: false,
  default_value: false,
} as const satisfies TQoreAppActionOption;

export const ODOO_FETCH_ALL_OPTION = {
  type: 'bool',
  required: false,
  default_value: false,
} as const satisfies TQoreAppActionOption;

/** Maximum per-page limit accepted by list_partners, list_leads, and list_companies */
export const ODOO_LIST_MAX_LIMIT = 10_000;

/**
 * Returns validated paging for list_partners, list_leads, and list_companies:
 * treats 0 (or omitted) as the default (50) for backward compatibility with older flows,
 * and allows up to ODOO_LIST_MAX_LIMIT (10,000) records per page.
 *
 * @throws OdooError when limit or offset is negative, non-integer, or exceeds the maximum
 */
export const getOdooListPaging = (opts: { limit?: number; offset?: number } | undefined) => {
  const rawLimit = opts?.limit;
  const limit = rawLimit === undefined || rawLimit === null || rawLimit === 0 ? 50 : rawLimit;
  const offset = opts?.offset ?? 0;

  if (!Number.isInteger(limit) || limit < 1 || limit > ODOO_LIST_MAX_LIMIT) {
    throw new OdooError(
      `the "limit" option must be from 1 to ${ODOO_LIST_MAX_LIMIT} (or 0 for default 50); got ${limit}`
    );
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new OdooError(`the "offset" option cannot be negative; got ${offset}`);
  }
  return { limit, offset };
};

const ORDERING_OPERATORS = new Set<string>(['<', '<=', '>', '>=']);
const PATTERN_OPERATORS = new Set<string>(['like', 'ilike']);
const SET_OPERATORS = new Set<string>(['in', 'not in']);
const OPERATOR_SET = new Set<string>(ODOO_FILTER_OPERATORS);

const ORDERABLE_FIELD_TYPES = new Set<string>([
  'integer',
  'float',
  'monetary',
  'date',
  'datetime',
  'char',
  'text',
  'html',
  'selection',
]);

const PATTERN_FIELD_TYPES = new Set<string>([
  'char',
  'text',
  'html',
  'selection',
  'reference',
  'many2one',
  'many2one_reference',
  'one2many',
  'many2many',
]);

const UNSUPPORTED_SET_FIELD_TYPES = new Set<string>(['binary', 'image', 'json', 'properties']);

const isCalendarDate = (text: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

const coerceOdooDate = (value: unknown, field: string): string => {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new OdooError(
        `filter value for date field "${field}" is not a valid date: ${JSON.stringify(value)}`
      );
    }
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      if (!isCalendarDate(trimmed)) {
        throw new OdooError(
          `filter value for date field "${field}" is not a valid calendar date: ${JSON.stringify(value)}`
        );
      }
      return trimmed;
    }
    return getOdooDateTime(trimmed, `filter.${field}`).slice(0, 10);
  }
  throw new OdooError(
    `filter value for date field "${field}" must be a date or ISO date string; got ${JSON.stringify(value)}`
  );
};

const coerceOdooInteger = (value: unknown, field: string): number => {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  throw new OdooError(
    `filter value for integer field "${field}" must be an integer; got ${JSON.stringify(value)}`
  );
};

const coerceOdooNumber = (value: unknown, field: string): number => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  throw new OdooError(
    `filter value for numeric field "${field}" must be a number; got ${JSON.stringify(value)}`
  );
};

const coerceOdooBoolean = (value: unknown, field: string): boolean => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true') {
      return true;
    }
    if (lower === 'false') {
      return false;
    }
  }
  throw new OdooError(
    `filter value for boolean field "${field}" must be a boolean ("true" or "false"); got ${JSON.stringify(value)}`
  );
};

const coerceOdooRelationalScalar = (
  value: unknown,
  field: string,
  operator: TOdooFilterOperator
): number | string => {
  if (PATTERN_OPERATORS.has(operator)) {
    if (typeof value === 'string') {
      return value;
    }
    throw new OdooError(
      `filter value for "${operator}" on field "${field}" must be a string; got ${JSON.stringify(value)}`
    );
  }
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
    if (trimmed.length > 0) {
      return value;
    }
  }
  throw new OdooError(
    `filter value for relational field "${field}" must be a positive integer ID or name; got ${JSON.stringify(value)}`
  );
};

const coerceOdooFilterScalar = (
  value: unknown,
  field: string,
  fieldType: string,
  operator: TOdooFilterOperator
): unknown => {
  if (
    (operator === '=' || operator === '!=' || operator === 'in' || operator === 'not in') &&
    (value === null || value === false)
  ) {
    if (fieldType !== 'boolean') {
      return false;
    }
  }

  switch (fieldType) {
    case 'boolean':
      return coerceOdooBoolean(value, field);
    case 'integer':
      return coerceOdooInteger(value, field);
    case 'float':
    case 'monetary':
      return coerceOdooNumber(value, field);
    case 'datetime':
      if (value instanceof Date || typeof value === 'string') {
        return getOdooDateTime(value, `filter.${field}`);
      }
      throw new OdooError(
        `filter value for datetime field "${field}" must be a date/time string or Date; got ${JSON.stringify(value)}`
      );
    case 'date':
      return coerceOdooDate(value, field);
    case 'char':
    case 'text':
    case 'html':
    case 'selection':
    case 'reference':
      if (typeof value === 'string') {
        return value;
      }
      throw new OdooError(
        `filter value for ${fieldType} field "${field}" must be a string; got ${JSON.stringify(value)}`
      );
    case 'many2one':
    case 'many2one_reference':
      return coerceOdooRelationalScalar(value, field, operator);
    case 'one2many':
    case 'many2many':
      if (Array.isArray(value) && (operator === '=' || operator === '!=')) {
        return value.map((item) => coerceOdooRelationalScalar(item, field, operator));
      }
      return coerceOdooRelationalScalar(value, field, operator);
    default:
      return value;
  }
};

/**
 * Validates and converts user filter conditions into an Odoo search domain, checking each operator and value
 * against the model's field definitions from `fields_get()`.
 *
 * Dotted paths (such as `country_id.code`) validate that the root segment exists on the model and that the
 * operator is valid, passing the value through to Odoo for the related field.
 *
 * @throws OdooError when a field does not exist on the model, an operator is invalid or incompatible with the
 * field's type, or a value cannot be coerced to the field's type
 */
export const buildOdooFilterDomain = async (
  client: IOdooClient,
  model: string,
  filters?: TOdooFilterCondition[]
): Promise<unknown[]> => {
  if (!filters || filters.length === 0) {
    return [];
  }

  const definitions = await getOdooFieldDefinitions(client, model);
  const domain: unknown[] = [];

  for (const condition of filters) {
    const field = typeof condition?.field === 'string' ? condition.field.trim() : '';
    if (!field) {
      throw new OdooError('each filter condition must specify a non-empty "field"');
    }

    const segments = field.split('.');
    if (segments.some((segment) => segment.length === 0)) {
      throw new OdooError(`invalid filter field path ${JSON.stringify(field)}`);
    }
    const rootField = segments[0];
    if (!Object.hasOwn(definitions, rootField)) {
      throw new OdooError(`field "${field}" does not exist on Odoo model "${model}"`);
    }

    const operator = (condition.searchType ?? '=') as string;
    if (!OPERATOR_SET.has(operator)) {
      throw new OdooError(
        `invalid filter operator ${JSON.stringify(operator)} for field "${field}"; allowed operators: ${ODOO_FILTER_OPERATORS.join(', ')}`
      );
    }

    const typedOp = operator as TOdooFilterOperator;

    // Dotted paths target a field on a related model; validate root segment & operator and pass value through
    if (segments.length > 1) {
      if (SET_OPERATORS.has(operator) && !Array.isArray(condition.value)) {
        throw new OdooError(
          `filter operator "${operator}" for field "${field}" requires a list of values; got ${JSON.stringify(condition.value)}`
        );
      }
      const value =
        condition.value === null && (operator === '=' || operator === '!=')
          ? false
          : condition.value;
      domain.push([field, typedOp, value]);
      continue;
    }

    const fieldType = definitions[rootField].type;
    if (ORDERING_OPERATORS.has(operator) && !ORDERABLE_FIELD_TYPES.has(fieldType)) {
      throw new OdooError(
        `filter operator "${operator}" is not supported for field "${field}" of type "${fieldType}"`
      );
    }
    if (PATTERN_OPERATORS.has(operator) && !PATTERN_FIELD_TYPES.has(fieldType)) {
      throw new OdooError(
        `filter operator "${operator}" is not supported for field "${field}" of type "${fieldType}"`
      );
    }
    if (SET_OPERATORS.has(operator) && UNSUPPORTED_SET_FIELD_TYPES.has(fieldType)) {
      throw new OdooError(
        `filter operator "${operator}" is not supported for field "${field}" of type "${fieldType}"`
      );
    }

    if (SET_OPERATORS.has(operator)) {
      if (!Array.isArray(condition.value)) {
        throw new OdooError(
          `filter operator "${operator}" for field "${field}" requires a list of values; got ${JSON.stringify(condition.value)}`
        );
      }
      const coercedList = condition.value.map((item) =>
        coerceOdooFilterScalar(item, field, fieldType, typedOp)
      );
      domain.push([field, typedOp, coercedList]);
    } else {
      const coercedValue = coerceOdooFilterScalar(condition.value, field, fieldType, typedOp);
      domain.push([field, typedOp, coercedValue]);
    }
  }

  return domain;
};

/**
 * Validates and builds an Odoo `order` string from a `{ field, direction }` sort option.
 *
 * @throws OdooError when `field` does not exist on the model or `direction` is not "asc" or "desc"
 */
export const buildOdooOrder = async (
  client: IOdooClient,
  model: string,
  sort?: { field?: string; direction?: string }
): Promise<string | undefined> => {
  if (!sort?.field) {
    return undefined;
  }
  const field = sort.field.trim();
  const segments = field.split('.');
  if (!field || segments.some((segment) => segment.length === 0)) {
    throw new OdooError(`invalid sort field ${JSON.stringify(sort.field)}`);
  }
  const definitions = await getOdooFieldDefinitions(client, model);
  if (!Object.hasOwn(definitions, segments[0])) {
    throw new OdooError(`sort field "${field}" does not exist on Odoo model "${model}"`);
  }
  const direction = (sort.direction ?? 'asc').toLowerCase();
  if (direction !== 'asc' && direction !== 'desc') {
    throw new OdooError(
      `the "sort.direction" option must be "asc" or "desc"; got ${JSON.stringify(sort.direction)}`
    );
  }
  return `${field} ${direction}`;
};

/**
 * The conditions that make a partner a customer or a vendor: the rank that Odoo raises with each invoice or bill,
 * or an order (Odoo does not raise the rank for an order that is not invoiced)
 */
const PARTNER_ROLES: Record<string, { rank: string; orders: string }> = {
  customer: { rank: 'customer_rank', orders: 'sale_order_ids' },
  supplier: { rank: 'supplier_rank', orders: 'purchase_line_ids' },
};

/**
 * Returns the conditions of the search for the customers or the vendors, with the fields that the server has
 *
 * @throws OdooError for another role, or when the server has none of the apps that know the role
 */
export const getOdooPartnerRoleDomain = async (
  client: IOdooClient,
  role: string
): Promise<unknown[]> => {
  if (!Object.hasOwn(PARTNER_ROLES, role)) {
    throw new OdooError(
      `the "role" option must be "customer" or "supplier"; got ${JSON.stringify(role)}`
    );
  }
  const fields = PARTNER_ROLES[role];
  const definitions = await getOdooFieldDefinitions(client, 'res.partner');
  const conditions = [
    ...(Object.hasOwn(definitions, fields.rank) ? [[fields.rank, '>', 0]] : []),
    ...(Object.hasOwn(definitions, fields.orders) ? [[fields.orders, '!=', false]] : []),
  ];
  if (!conditions.length) {
    throw new OdooError(
      `the "role" option needs the Invoicing or ${role === 'customer' ? 'Sales' : 'Purchase'} app in Odoo, which ` +
        'knows the orders or invoices of the partners'
    );
  }
  return conditions.length === 2 ? ['|', ...conditions] : conditions;
};
