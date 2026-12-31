// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getContentfulScopedClient } from '../client';
import { getDefaultLocale } from './contentful-type-mapping';
import { readContentfulChoices } from './read-choices';

export const getContentfulAssetAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const spaceId = context?.opts?.space_id;
  const environmentId = context?.opts?.environment_id || 'master';

  if (!context?.conn_opts?.token || !spaceId) {
    return [];
  }

  const client = getContentfulScopedClient(context, spaceId, environmentId);
  const defaultLocale = await getDefaultLocale(client);

  // the newest come first, as a list can have more than the choices take; the order is the same for all pages
  const readPage = (page: object) =>
    client.asset.getMany({ query: { order: '-sys.createdAt,sys.id', ...page } });

  return await readContentfulChoices('assets', readPage, (asset) => {
    const fields = asset.fields as Record<string, Record<string, unknown>>;
    const title =
      fields.title?.[defaultLocale] || fields.title?.[Object.keys(fields.title || {})[0]];

    return {
      value: asset.sys.id,
      display_name: title ? String(title) : asset.sys.id,
    };
  });
};
