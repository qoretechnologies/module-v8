// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { idText } from '../../../global/helpers/path-id';
import { AzureDevOpsError } from '../constants';

/** Checks the ID of a record of Azure DevOps before a request; the name is the option's */
export const typedId = (id: unknown, name: string): string => idText(id, name, AzureDevOpsError);

/** Checks an optional ID of Azure DevOps; undefined, null and "" stay unset as on develop */
export const optionalTypedId = (id: unknown, name: string): string | undefined => {
  if (id === undefined || id === null || id === '') {
    return undefined;
  }

  return typedId(id, name);
};
