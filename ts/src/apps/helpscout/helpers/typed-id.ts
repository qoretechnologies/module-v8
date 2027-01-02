// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idNumber } from '../../../global/helpers/path-id';
import { HelpScoutError } from '../constants';

/** Checks a Help Scout ID before a request; the name is the option's */
export const typedId = (id: unknown, name: string): number => idNumber(id, name, HelpScoutError);

/** Checks an optional Help Scout ID; undefined, null, "" and 0 stay unset as on develop */
export const optionalTypedId = (id: unknown, name: string): number | undefined => {
  if (id === undefined || id === null || id === '' || id === 0) {
    return undefined;
  }

  return typedId(id, name);
};

/** Checks an optional list of Help Scout IDs; undefined, null and '' stay unset, and an empty list stays one */
export const optionalTypedIds = (ids: unknown, name: string): number[] | undefined =>
  ids === undefined || ids === null || ids === ''
    ? undefined
    : (Array.isArray(ids) ? ids : [ids]).map((id) => typedId(id, name));
