// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idNumber } from '../../../global/helpers/path-id';
import { CopperCrmError } from '../constants';

/** Checks the ID of a record of Copper, a whole number from 1 on, before a request; the name is the option's */
export const typedId = (id: unknown, name: string): number => idNumber(id, name, CopperCrmError);

/**
 * Returns a copy of the options in which the IDs of these optional ones, or of the entries of a list, are checked
 *
 * An option that is not set, or is empty, stays as it is.
 */
export const withTypedIds = <T extends object>(options: T, names: (keyof T & string)[]): T => {
  const result = { ...options } as Record<string, unknown>;
  for (const name of names) {
    const value = result[name];
    if (Array.isArray(value)) {
      result[name] = value.map((id) => typedId(id, name));
    } else if (value !== undefined && value !== null && value !== '') {
      result[name] = typedId(value, name);
    }
  }
  return result as T;
};
