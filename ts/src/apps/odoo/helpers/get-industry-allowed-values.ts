import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooIndustryFields = ['id', 'name', 'full_name'] as const;

type TOdooIndustry = { id: number } & {
  [K in (typeof OdooIndustryFields)[number]]: string;
};

const mapOdooIndustryToAllowedValue = (industry: TOdooIndustry): IQoreAllowedValue<number> => ({
  value: industry.id,
  display_name: industry.name,
  desc: `Full Name: ${industry.full_name || industry.name}\nID: ${industry.id}`,
});

export const getOdooIndustryAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooIndustry>({
    ...connection,
    model: 'res.partner.industry',
    fields: [...OdooIndustryFields],
    mapItemToAllowedValue: mapOdooIndustryToAllowedValue,
  });
};
