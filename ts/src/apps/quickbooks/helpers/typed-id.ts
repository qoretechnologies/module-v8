// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { encodePathId, idText } from '../../../global/helpers/path-id';
import { QuickbooksError } from '../constants';

/** Checks a QuickBooks ID before a request; the name is the option's */
export const typedId = (id: unknown, name: string): string => idText(id, name, QuickbooksError);

/** Checks and encodes a QuickBooks ID for a path read (quickbooks-node-promise does not encode IDs) */
export const typedPathId = (id: unknown, name: string): string =>
  encodePathId(id, name, QuickbooksError);

/** Checks an optional QuickBooks ID; undefined, null and "" stay unset as on develop */
export const optionalTypedId = (id: unknown, name: string): string | undefined => {
  if (id === undefined || id === null || id === '') {
    return undefined;
  }

  return typedId(id, name);
};
