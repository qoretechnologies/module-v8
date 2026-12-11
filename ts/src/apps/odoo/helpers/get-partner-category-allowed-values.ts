import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooPartnerCategoryFields = ['id', 'name', 'color', 'parent_id'] as const;

type TOdooPartnerCategory = { id: number } & {
  [K in (typeof OdooPartnerCategoryFields)[number]]: any;
};

const mapOdooPartnerCategoryToAllowedValue = (
  category: TOdooPartnerCategory
): IQoreAllowedValue<number> => ({
  value: category.id,
  display_name: category.name,
  desc: `ID: ${category.id}${category.parent_id ? `\nParent: ${category.parent_id[1]}` : ''}`,
});

export const getOdooPartnerCategoryAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooPartnerCategory>({
    ...connection,
    model: 'res.partner.category',
    fields: [...OdooPartnerCategoryFields],
    mapItemToAllowedValue: mapOdooPartnerCategoryToAllowedValue,
  });
};
