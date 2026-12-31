// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getContentfulScopedClient } from '../client';
import { readContentfulChoices } from './read-choices';

export const getContentfulContentTypeAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const spaceId = context?.opts?.space_id;
  const environmentId = context?.opts?.environment_id || 'master';

  if (!context?.conn_opts?.token || !spaceId) {
    return [];
  }

  const client = getContentfulScopedClient(context, spaceId, environmentId);

  return await readContentfulChoices(
    'content types',
    (query) => client.contentType.getMany({ query }),
    (ct) => ({
      value: ct.sys.id,
      display_name: ct.name,
    }),
    1000
  );
};
