import { TQoreGetAllowedValuesFunction } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../global/helpers';
import { nextOffset, readChoices } from '../../../global/helpers/choice-list';
import { BREVO_CONN_OPTIONS, BrevoError, extractBrevoError } from '../constants';
import { createBrevoClient } from './constants';

export const getBrevoFolderAllowedValues: TQoreGetAllowedValuesFunction<
  typeof BREVO_CONN_OPTIONS,
  number
> = async (context) => {
  const { token } = getQoreContextRequiredValues({
    context,
    connectionFields: ['token'],
    ErrorClass: BrevoError,
  });

  const client = createBrevoClient(token);

  try {
    const name = 'Brevo, folders';

    return await readChoices(
      name,
      async (position) => {
        const offset = Number(position ?? 0);
        const { body } = await client.contactsClient.getFolders(50, offset);
        return { items: body.folders, next: nextOffset(offset, body.folders, body.count, name) };
      },
      (folder) => ({
        value: folder.id,
        display_name: folder.name,
      })
    );
  } catch (error) {
    throw new BrevoError(`Failed to get folders: ${extractBrevoError(error)}`);
  }
};
