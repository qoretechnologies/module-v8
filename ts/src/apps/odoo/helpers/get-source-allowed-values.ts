import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooSourceFields = ['id', 'name'] as const;
type TOdooSource = { id: number } & { [K in (typeof OdooSourceFields)[number]]: string };

const mapOdooSource = (source: TOdooSource): IQoreAllowedValue<number> => ({
  value: source.id,
  display_name: source.name,
});

export const getOdooMarketingSourceAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues({
    model: 'utm.source',
    fields: [...OdooSourceFields],
    mapItemToAllowedValue: mapOdooSource,
    ...connection,
  });
};
