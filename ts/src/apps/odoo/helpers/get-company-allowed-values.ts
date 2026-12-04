import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooCompanyFields = ['id', 'name'] as const;

type TOdooCompany = { id: number } & {
  [K in (typeof OdooCompanyFields)[number]]: string;
};

const mapOdooCompanyToAllowedValue = (company: TOdooCompany): IQoreAllowedValue<number> => ({
  value: company.id,
  display_name: company.name,
});

export const getOdooCompanyAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooCompany>({
    ...connection,
    model: 'res.company',
    fields: [...OdooCompanyFields],
    mapItemToAllowedValue: mapOdooCompanyToAllowedValue,
  });
};
