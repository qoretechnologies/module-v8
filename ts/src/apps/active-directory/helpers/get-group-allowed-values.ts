import { TCustomConnOptions, TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { ActiveDirectoryError } from '../constants';
import { readActiveDirectoryChoices } from './constants';

type TActiveDirectoryItem = {
  id: string;
  displayName: string;
  description?: string;
};

export const getActiveDirectoryGroupAllowedValues: TQoreGetAllowedValuesFunction<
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
      'groups',
      '/groups',
      (group: TActiveDirectoryItem) => ({
        value: group.id,
        display_name: group.displayName,
        ...(group.description && { desc: group.description }),
      })
    );
  } catch (error) {
    throw new ActiveDirectoryError(`Failed to fetch groups: ${error.message || error}`);
  }
};
