// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
import { SupabaseError } from '../constants';

/**
 * Returns the name of a table as one name in the path of a request, for the client's from(), which puts it into the
 * address as it is: "/", "?", "#" and ".." in it would otherwise choose another address of the project.
 *
 * All characters of the name are taken as they are; a name that is encoded already is not decoded. Characters that
 * have no meaning within one name of a path, such as ":" and "$", are not encoded, so that a usual name gives the same
 * request as without this function.
 */
export const getSupabaseTablePath = (tableName: unknown): string => {
  if (typeof tableName !== 'string' || !tableName.trim() || ['.', '..'].includes(tableName)) {
    throw new SupabaseError(`No request was sent: "${tableName}" is not the name of a table`);
  }

  try {
    return encodeURIComponent(tableName).replace(
      /%(?:3A|40|2C|3B|3D|2B|24|26)/g,
      decodeURIComponent
    );
  } catch {
    // encodeURIComponent() refuses half of a surrogate pair
    throw new SupabaseError(
      'No request was sent: the name of the table has text that cannot be sent in an address'
    );
  }
};
