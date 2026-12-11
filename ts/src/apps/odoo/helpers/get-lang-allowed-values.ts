import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooLangFields = ['id', 'display_name', 'code'] as const;

type TOdooLang = { id: number } & {
  [K in (typeof OdooLangFields)[number]]: string;
};

const mapOdooLangToAllowedValue = (lang: TOdooLang): IQoreAllowedValue<string> => ({
  value: lang.code,
  display_name: lang.display_name,
  desc: `Code: ${lang.code}\n`,
});

export const getOdooLangIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooLang>({
    ...connection,
    model: 'res.lang',
    fields: [...OdooLangFields],
    mapItemToAllowedValue: mapOdooLangToAllowedValue,
  });
};
