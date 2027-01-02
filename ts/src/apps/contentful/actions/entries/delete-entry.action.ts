import { EQoreAppActionCode, QoreAppCreator, TQoreOptions } from '@qoretechnologies/ts-toolkit';
import { getQoreContextRequiredValues } from '../../../../global/helpers';
import { getContentfulScopedClient } from '../../client';
import { CONTENTFUL_APP_NAME, ContentfulError } from '../../constants';
import { getContentfulEntryAllowedValues } from '../../helpers/get-entry-allowed-values';
import { contentfulBaseWithContentTypeOptions } from '../../helpers/shared-options';
import { isUnconfirmedRequest } from '../../../../global/helpers/unconfirmed-request';
import { encodePathId } from '../../../../global/helpers/path-id';
import { getGivenOption } from '../../../../global/helpers/given-option';

const action = 'delete_entry';

const options = {
  ...contentfulBaseWithContentTypeOptions,
  entry_id: {
    type: 'string',
    required: true,
    allowed_values_creatable: true,
    get_allowed_values: getContentfulEntryAllowedValues,
    depends_on: ['content_type_id'],
  },
} satisfies TQoreOptions;

const DeleteEntry = QoreAppCreator.createLocalizedAction<typeof options>({
  app: CONTENTFUL_APP_NAME,
  action,
  action_code: EQoreAppActionCode.ACTION,
  options,
  response_type: {
    type: 'hash',
    fields: {
      id: { type: 'string', short_desc: 'Deleted entry ID' },
      deleted: { type: 'bool', short_desc: 'Whether the entry was successfully deleted' },
    },
  },
  api_function: async (obj, _opts, context) => {
    const { space_id, entry_id } = getQoreContextRequiredValues({
      context: { ...context, opts: obj },
      optionFields: ['space_id', 'entry_id'],
      ErrorClass: ContentfulError,
    });

    const environmentId =
      getGivenOption(obj, 'environment_id', 'use "master"', ContentfulError) || 'master';

    try {
      const client = getContentfulScopedClient(context, space_id, environmentId);

      // Unpublish if published before deleting
      try {
        const entry = await client.entry.get({
          entryId: encodePathId(entry_id, 'entry_id', ContentfulError),
        });
        if ((entry.sys as any).publishedVersion) {
          await client.entry.unpublish({
            entryId: encodePathId(entry_id, 'entry_id', ContentfulError),
          });
        }
      } catch (error) {
        if (isUnconfirmedRequest(error)) {
          throw error;
        }
        // Entry may already be unpublished
      }

      await client.entry.delete({ entryId: encodePathId(entry_id, 'entry_id', ContentfulError) });

      return { id: entry_id, deleted: true };
    } catch (error) {
      throw new ContentfulError(`Failed to delete entry: ${error}`);
    }
  },
});

export default DeleteEntry;
