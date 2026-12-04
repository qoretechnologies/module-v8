import {
  IQoreAllowedValue,
  TCustomConnOptions,
  TQoreGetAllowedValuesFunction,
} from '@qoretechnologies/ts-toolkit';
import { fetchOdooAllowedValues, getOdooConnection } from './constants';

const OdooUserFields = ['id', 'display_name', 'email', 'role'] as const;

type TOdooUser = {
  id: number;
  display_name: string;
  email?: string | false;
  role?: string | false;
};

const mapOdooUserToAllowedValue = (user: TOdooUser): IQoreAllowedValue<number> => ({
  value: user.id,
  display_name: user.display_name,
  // Odoo 17 has no "role" of a user
  desc: `Email: ${user.email || ''}` + (user.role ? `\nRole: ${user.role}` : ''),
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
