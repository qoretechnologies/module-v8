// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  IQoreAllowedValue,
  QorusRequest,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { AIRTABLE_APP_NAME, AirtableError } from '../constants';
import { apiPath, checkPathId } from '../../../global/helpers/path-id';

type Table = {
  id: string;
  name: string;
};

const mapAirtableItemToAllowedValue = (item: Table): IQoreAllowedValue<string> => ({
  value: item.id!,
  display_name: item.name,
});

export const getAirtableTableIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token, base_id } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    optionFields: ['base_id'],
    ErrorClass: AirtableError,
  });

  const items: IQoreAllowedValue<string>[] = [];

  const response = await QorusRequest.get<{ data: { tables: Table[] } }>(
    {
      path: apiPath`/v0/meta/bases/${checkPathId(base_id, 'base_id', AirtableError)}/tables`,
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    {
      url: 'https://api.airtable.com',
      endpointId: AIRTABLE_APP_NAME,
    }
  );

  items.push(...(response?.data.tables || []).map((table) => mapAirtableItemToAllowedValue(table)));

  return items;
};
