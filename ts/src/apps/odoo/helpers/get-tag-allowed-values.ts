import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooTagFields = ['id', 'name'] as const;

type TOdooTag = { id: number } & {
  [K in (typeof OdooTagFields)[number]]: string;
};

const mapOdooTagToAllowedValue = (tag: TOdooTag): IQoreAllowedValue<number> => ({
  value: tag.id,
  display_name: tag.name,
});

export const getOdooLeadTagAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooTag>({
    ...connection,
    model: 'crm.tag',
    fields: [...OdooTagFields],
    mapItemToAllowedValue: mapOdooTagToAllowedValue,
  });
};
