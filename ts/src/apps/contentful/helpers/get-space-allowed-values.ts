// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { MAX_CHOICES } from '../../../global/helpers/choice-list';
import { getContentfulClient } from '../client';
import { readContentfulChoices } from './read-choices';

export const getContentfulSpaceAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  if (!context?.conn_opts?.token) {
    return [];
  }

  const client = getContentfulClient(context);

  const toChoice = (space: { sys: { id: string }; name: string }): IQoreAllowedValue<string> => ({
    value: space.sys.id,
    display_name: space.name,
  });

  // First try the direct /spaces endpoint
  const spaces = await readContentfulChoices(
    'spaces',
    (query) => client.space.getMany({ query }),
    toChoice
  );
  if (spaces.length > 0) {
    return spaces;
  }

  // If no spaces found, try via organizations (org-scoped tokens)
  const orgs = await readContentfulChoices(
    'organizations',
    (query) => client.organization.getAll({ query }),
    toChoice
  );
  const results: IQoreAllowedValue<string>[] = [];

  for (const org of orgs) {
    results.push(
      ...(await readContentfulChoices(
        'spaces of an organization',
        (query) => client.space.getManyForOrganization({ organizationId: org.value, query }),
        toChoice
      ))
    );
    if (results.length >= MAX_CHOICES) {
      break;
    }
  }

  return results.slice(0, MAX_CHOICES);
};
