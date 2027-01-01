// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getContentfulScopedClient } from '../client';
import { getDefaultLocale } from './contentful-type-mapping';
import { readContentfulChoices } from './read-choices';
import { idText } from '../../../global/helpers/path-id';
import { ContentfulError } from '../constants';

export const getContentfulEntryAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const spaceId = context?.opts?.space_id;
  const environmentId = context?.opts?.environment_id || 'master';

  if (!context?.conn_opts?.token || !spaceId) {
    return [];
  }

  // the ID is checked before the first request, which reads the default locale
  const contentType = context?.opts?.content_type_id;
  const contentTypeId = contentType && idText(contentType, 'content_type_id', ContentfulError);
  const client = getContentfulScopedClient(context, spaceId, environmentId);
  const defaultLocale = await getDefaultLocale(client);

  // the newest come first, as a list can have more than the choices take; the order is the same for all pages
  const query: Record<string, unknown> = { order: '-sys.createdAt,sys.id' };
  if (contentTypeId) {
    query.content_type = contentTypeId;
  }

  const readPage = (page: object) => client.entry.getMany({ query: { ...query, ...page } });

  return await readContentfulChoices('entries', readPage, (entry) => {
    const fields = entry.fields as Record<string, Record<string, unknown>>;
    const displayField = Object.keys(fields)[0];
    const displayValue = displayField
      ? String(fields[displayField]?.[defaultLocale] || entry.sys.id)
      : entry.sys.id;

    return {
      value: entry.sys.id,
      display_name: displayValue,
    };
  });
};
