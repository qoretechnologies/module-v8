import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooUserFields = ['id', 'display_name', 'email', 'role'] as const;

type TOdooUser = { id: number } & {
  [K in (typeof OdooUserFields)[number]]: string;
};

const mapOdooUserToAllowedValue = (user: TOdooUser): IQoreAllowedValue<number> => ({
  value: user.id,
  display_name: user.display_name,
  desc: `Email: ${user.email}\n` + `Role: ${user.role}`,
});

export const getOdooUserIdAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  number
> = async (context) => {
  const connection = getOdooConnection(context);

  return await fetchOdooAllowedValues<TOdooUser>({
    ...connection,
    model: 'res.users',
    fields: [...OdooUserFields],
    mapItemToAllowedValue: mapOdooUserToAllowedValue,
  });
};
