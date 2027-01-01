import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ActiveDirectoryError } from '../constants';
import { readActiveDirectoryChoices } from './constants';

type TActiveDirectoryItem = {
  id: string;
  displayName: string;
  userPrincipalName: string;
  mail: string;
};

export const getActiveDirectoryUserAllowedValues: TQoreGetAllowedValuesFunction<
  TCustomConnOptions,
  string
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: ActiveDirectoryError,
  });

  try {
    return await readActiveDirectoryChoices(
      token,
      'users',
      '/users',
      (user: TActiveDirectoryItem) => ({
        value: user.id,
        display_name: `${user.displayName} (${user.mail || user.userPrincipalName || ''})`,
      })
    );
  } catch (error) {
    throw new ActiveDirectoryError(`Failed to fetch users: ${error.message || error}`);
  }
};
