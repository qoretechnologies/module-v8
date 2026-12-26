// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TQoreGetDynamicTypeFunction } from '@qoretechnologies/ts-toolkit';

/**
 * The columns of a table or the fields of an entry for an action that changes one that exists. The service's default
 * values are for new ones: Qore fills in the default value of an option that is not given, so an update would write it
 * over the value that is stored. A new entry gets the default values from the service itself.
 */
export const withoutDefaultValues =
  (getType: TQoreGetDynamicTypeFunction): TQoreGetDynamicTypeFunction =>
  async (context) => {
    const type = await getType(context);
    if (!type || typeof type !== 'object' || !('fields' in type) || !type.fields) {
      return type;
    }
    const fields = Object.fromEntries(
      Object.entries(type.fields).map(([name, field]) => {
        const { default_value: _default_value, ...rest } = field;
        return [name, rest];
      })
    );
    return { ...type, fields } as typeof type;
  };
