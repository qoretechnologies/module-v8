// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { SupabaseError } from '../constants';

const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'in'] as const;
const KEYS = ['field', 'operator', 'value'];

type TDeleteFilter = {
  field: string;
  operator: (typeof OPERATORS)[number];
  value: any;
};

/**
 * The service reads these parameters as options of the request and not as columns to filter on: "limit=eq.5" limits
 * nothing and filters nothing. The client itself also sets "select", in place of a filter with this name, and
 * "apikey" is the name of the key. The same names in double quotes are columns.
 */
const REQUEST_OPTIONS = [
  'select',
  'columns',
  'on_conflict',
  'order',
  'limit',
  'offset',
  'and',
  'or',
  'apikey',
];

/**
 * A column, or a value in a JSON column, that the service reads as it is written. Without double quotes
 * - it takes the letters, digits, spaces, "_", "$" and "-" at the beginning of a name and ignores the rest, so
 *   "price(eur)" would filter on the column "price"; the keys of a JSON path can have all characters but a few
 * - it removes the spaces at the beginning and the end of a name or a key, and beside a "-" in it, so "a " would filter
 *   on the column "a"
 * A name or a key in double quotes can have all characters.
 */
const QUOTED = '"(?:[^"\\\\]|\\\\.)+"';
// parts that a "-" joins, each without a space at its beginning and its end
const joined = (character: string): string => {
  const part = `(?!\\s)${character}+(?<!\\s)`;
  return `${part}(?:-${part})*`;
};
const COLUMN = new RegExp(
  `^(?:${QUOTED}|${joined('[\\p{L}0-9_ $]')})(?:->>?(?:${QUOTED}|-[0-9]+|${joined('[^"(\\-:.,>)]')}))*$`,
  'u'
);

const isBlank = (value: unknown): boolean => String(value).trim() === '';

const refuse = (reason: string): never => {
  throw new SupabaseError(`No rows were deleted: ${reason}`);
};

/**
 * Returns the filter for a deletion; throws an error when the request would go out without the filter, or with a
 * filter that names other rows than the option does
 */
export const getSupabaseDeleteFilter = (filter: any): TDeleteFilter => {
  const { field, operator, value } = filter ?? {};

  if (typeof field !== 'string' || isBlank(field)) {
    return refuse('the filter has no field');
  }

  // a second condition, for example, would not be sent
  const unknown = Object.keys(filter).find((key) => !KEYS.includes(key));
  if (unknown !== undefined) {
    return refuse(`the filter has an unknown key "${unknown}"; it can have ${KEYS.join(', ')}`);
  }

  if (REQUEST_OPTIONS.includes(field)) {
    return refuse(
      `the service can take "${field}" as an option of the request; the name of a column "${field}" has to be in double quotes`
    );
  }

  if (!COLUMN.test(field)) {
    return refuse(
      `the service would not read the field "${field}" as it is; a name has to be in double quotes if it has a space at its beginning, at its end or beside a "-", or other characters than letters, digits, spaces, "_", "$" and "-"`
    );
  }

  if (!OPERATORS.includes(operator)) {
    return refuse(
      isBlank(operator ?? '')
        ? 'the filter has no operator'
        : `the filter's operator "${operator}" is not one of ${OPERATORS.join(', ')}`
    );
  }

  if (!['string', 'number', 'bigint', 'boolean'].includes(typeof value)) {
    return refuse(
      value === undefined || value === null
        ? 'the filter has no value'
        : "the filter's value is not a text"
    );
  }

  // only "eq" with an empty text names rows of its own: those with an empty text. "neq", "gt" and "gte" would name
  // almost every row
  if (operator !== 'eq' && isBlank(value)) {
    return refuse(`the filter's value is empty, which only the operator "eq" takes`);
  }

  // the result of a calculation without a number: for the service it is greater than all numbers, so these operators
  // would name every row that has one
  if (
    ['neq', 'lt', 'lte'].includes(operator) &&
    /^\s*[+-]?nan(\(\w*\))?\s*$/i.test(String(value))
  ) {
    return refuse(
      `the filter's value is NaN (not a number), which the operator "${operator}" can't take`
    );
  }

  // these name every row that has a number or a date, but for the infinite ones
  const infinite = /^\s*([+-]?)inf(inity)?\s*$/i.exec(String(value));
  if (
    infinite &&
    (operator === 'neq' || (infinite[1] === '-' ? ['gt', 'gte'] : ['lt', 'lte']).includes(operator))
  ) {
    return refuse(
      `the filter's value is infinite, so the operator "${operator}" would name nearly every row`
    );
  }

  // such a pattern names no text, only a length at most: "%" and "%%" name every row that has a text
  if (['like', 'ilike'].includes(operator) && isBlank(String(value).replace(/[%*_]/g, ''))) {
    return refuse(`the filter's pattern has only wildcards (%, * and _)`);
  }

  if (operator === 'in') {
    if (String(value).split(',').some(isBlank)) {
      return refuse(`the filter's list of values has an empty entry`);
    }

    // the client sends them as they are, and the service reads them as signs of its own
    if (/["\\]/.test(String(value))) {
      return refuse(`the filter's list of values has a double quote or a backslash`);
    }
  }

  return { field, operator, value };
};
