// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getContentfulClient } from '../client';
import { readContentfulChoices } from './read-choices';

export const getContentfulEnvironmentAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const spaceId = context?.opts?.space_id;

  if (!context?.conn_opts?.token || !spaceId) {
    return [];
  }

  const client = getContentfulClient(context);

  return await readContentfulChoices(
    'environments',
    (query) => client.environment.getMany({ spaceId, query }),
    (env) => ({
      value: env.sys.id,
      display_name: env.name,
    })
  );
};
