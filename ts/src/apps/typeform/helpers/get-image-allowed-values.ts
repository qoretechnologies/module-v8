// Copyright 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT

import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { Typeform } from '@typeform/api-client';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { TypeformError } from '../constants';
import { createTypeformClient } from './create-client';

type Image = Typeform.Image;

const mapTypeformItemToAllowedValue = (item: Image): IQoreAllowedValue<string> => ({
  value: item.id!,
  display_name: item.file_name,
  desc: `Id: ${item.id}\nMedia Type: ${item.media_type}\n`,
});

export const getTypeformImageIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: TypeformError,
  });

  const client = createTypeformClient({ token });

  const items: Image[] = [];

  const images = await client.images.list();
  items.push(...images);

  return items.map(mapTypeformItemToAllowedValue);
};
