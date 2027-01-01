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
import { readChoices } from '../../../global/helpers/choice-list';

type Base = {
  id: string;
  name: string;
  permissionLevel: string;
};

const mapAirtableItemToAllowedValue = (item: Base): IQoreAllowedValue<string> => ({
  value: item.id!,
  display_name: item.name,
  desc: `Permission Level: ${item.permissionLevel}`,
});

export const getAirtableBaseIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: AirtableError,
  });

  return await readChoices(
    'Airtable, bases',
    async (offset) => {
      const response = await QorusRequest.get<{ data: { bases: Base[]; offset?: string } }>(
        {
          path: '/v0/meta/bases',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          ...(offset && { params: { offset } }),
        },
        {
          url: 'https://api.airtable.com',
          endpointId: AIRTABLE_APP_NAME,
        }
      );

      return { items: response?.data.bases, next: response?.data.offset };
    },
    mapAirtableItemToAllowedValue
  );
};
