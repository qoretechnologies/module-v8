import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { getOdooEndpoint } from '../client';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooCountryFields = ['id', 'display_name', 'code', 'image_url'] as const;

type TOdooCountry = { id: number } & {
  [K in (typeof OdooCountryFields)[number]]: string;
};

const mapOdooCountryToAllowedValue =
  (serverUrl: string) =>
  (country: TOdooCountry): IQoreAllowedValue<number> => ({
    value: country.id,
    display_name: country.display_name,
    desc: `Code: ${country.code}\n`,
    ...(country.image_url && { image: `${serverUrl}${country.image_url}` }),
  });

export const getOdooCountryIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooCountry>({
    ...connection,
    model: 'res.country',
    fields: [...OdooCountryFields],
    mapItemToAllowedValue: mapOdooCountryToAllowedValue(getOdooEndpoint(connection).url),
  });
};
